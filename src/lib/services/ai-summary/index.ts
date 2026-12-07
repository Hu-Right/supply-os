/**
 * AI 拆标摘要服务编排 v2
 * @module lib/services/ai-summary
 * @description 缓存优先 → 组装 prompt（公告 + 附件 + 供应商画像含简介）→ 调用 LLM → 落库。
 *              支持 6 维度分析 + 流式输出。forceRegenerate 时先删缓存。
 */
import type { Pool, RowDataPacket } from "mysql2/promise";
import { LlmConfigRepo } from "../../repos/llm-config.repo";
import { AiSummaryRepo, type AiSummaryRow } from "../../repos/ai-summary.repo";
import { encryptApiKey } from "./crypto";
import { callLlmForSummary, callLlmForSummaryStream, parseAiSummaryResponse } from "./llm-client";
import { SYSTEM_PROMPT, buildUserPrompt, type NoticePromptFields } from "./prompt";
import { extractAttachmentsText } from "./doc-extractor";
import {
  errNoticeNotFound, errLlmCallFailed, errLlmBadFormat,
} from "./errors";
import { resolveLlmCredentials } from "../ai/shared/llm-credentials";
import { fetchSupplierProfile, supplierProfileFingerprint } from "../ai/shared/supplier-profile";
import { loadNoticeRequirements } from "../notice-public/requirements";

export interface AiSummaryResult {
  coreDeliverables: string;
  keyQualifications: string;
  paymentCycle: string;
  competitiveLandscape: string;
  bidStrategy: string;
  riskAlerts: string;
  model: string;
  cached: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
}

/** 公告分析所需字段（新主表 notice + notice_doc） */
async function fetchNoticeForPrompt(pool: Pool, noticeId: number): Promise<RowDataPacket | null> {
  const [rows] = await pool.query(
    `SELECT n.id, n.title_orig AS title, n.procurement_type AS notice_type,
            n.buyer_name_raw AS agency, n.country_code AS country,
            DATE_FORMAT(FROM_UNIXTIME(NULLIF(n.deadline_at, 0)), '%Y-%m-%d') AS deadline,
            CONCAT_WS(' ', n.amount_value, n.amount_currency) AS estimated_value,
            n.content_orig AS description,
            (SELECT JSON_ARRAYAGG(JSON_OBJECT('name', d.name, 'url', d.source_url))
               FROM notice_doc d WHERE d.notice_id = n.id) AS documents
       FROM notice n WHERE n.id = ? LIMIT 1`,
    [noticeId],
  );
  return (rows as RowDataPacket[])[0] ?? null;
}

/** 主表补充字段：中文正文/采购方原文；资格条件读 notice_requirement */
async function enrichFromNotice(pool: Pool, noticeId: number, notice: RowDataPacket): Promise<RowDataPacket> {
  const [rows] = await pool.query(
    `SELECT n.content_zh AS description_cn, n.buyer_name_raw AS agency_full
     FROM notice n
     WHERE n.id = ?
     LIMIT 1`,
    [noticeId],
  );
  const pub = (rows as RowDataPacket[])[0];
  const requirements = await loadNoticeRequirements(pool, noticeId);
  const requirementsText = requirements.map((r) => r.title).join("\n");
  if (!pub) return { ...notice, requirements_text: requirementsText } as RowDataPacket;
  return {
    ...notice,
    description_cn: pub.description_cn || "",
    agency_full: pub.agency_full || notice.agency_full || "",
    requirements_text: requirementsText,
  } as RowDataPacket;
}

function toResult(cached: RowDataPacket | null, cachedFlag: boolean, model: string, inputTokens: number | null, outputTokens: number | null): AiSummaryResult {
  return {
    coreDeliverables: cached?.core_deliverables || "",
    keyQualifications: cached?.key_qualifications || "",
    paymentCycle: cached?.payment_cycle || "",
    competitiveLandscape: cached?.competitive_landscape || "",
    bidStrategy: cached?.bid_strategy || "",
    riskAlerts: cached?.risk_alerts || "",
    model: cached?.model || model,
    cached: cachedFlag,
    inputTokens: cached?.input_tokens ?? inputTokens,
    outputTokens: cached?.output_tokens ?? outputTokens,
  };
}

/**
 * 读「当前画像下仍然有效」的摘要缓存。
 *
 * 缓存行记录了生成时的 profile_hash；企业资料/诊断任一字段变化 → 指纹变化 → 视为未命中。
 * 画像查询失败时保守返回旧缓存（详情页不要因为一次画像读失败就整块消失）。
 */
export async function getCachedAiSummary(
  pool: Pool,
  userId: number,
  noticeId: number,
): Promise<AiSummaryRow | null> {
  const cached = await new AiSummaryRepo(pool).find(userId, noticeId);
  if (!cached) return null;
  const supplier = await fetchSupplierProfile(pool, userId).catch(() => undefined);
  // 画像查询失败：保守返回旧缓存，不因为一次读失败把详情页的摘要整块拿掉
  if (supplier === undefined) return cached;
  return cached.profile_hash === supplierProfileFingerprint(supplier) ? cached : null;
}

/** 主入口：获取或生成 AI 摘要（非流式，用于缓存回填） */
export async function getOrGenerateAiSummary(
  pool: Pool,
  userId: number,
  noticeId: number,
  forceRegenerate = false,
): Promise<AiSummaryResult> {
  const summaryRepo = new AiSummaryRepo(pool);

  if (forceRegenerate) await summaryRepo.remove(userId, noticeId);

  // 画像指纹用于判断缓存是否还属于「当前这版企业」；必须与生成时写入的一致。
  const supplier = await fetchSupplierProfile(pool, userId);
  const profileHash = supplierProfileFingerprint(supplier);

  const cached = await summaryRepo.find(userId, noticeId);
  if (cached && cached.profile_hash === profileHash && String(cached.core_deliverables ?? "").trim()) {
    return toResult(cached, true, cached.model || "", cached.input_tokens ?? null, cached.output_tokens ?? null);
  }
  // 旧版本缓存（profile_hash 为 NULL）或画像已变更：删掉旧结果，避免「生成失败后仍展示过期摘要」
  if (cached) await summaryRepo.remove(userId, noticeId);

  const creds = await resolveLlmCredentials(pool, userId);

  const noticeBase = await fetchNoticeForPrompt(pool, noticeId);
  if (!noticeBase) errNoticeNotFound();
  const notice = await enrichFromNotice(pool, noticeId, noticeBase);

  // 附件文本提取（静默降级）
  const attachmentsText = await extractAttachmentsText(notice.documents).catch(() => "");

  const userPrompt = buildUserPrompt(
    { ...notice, attachments_text: attachmentsText } as unknown as NoticePromptFields,
    supplier,
  );

  let result: Awaited<ReturnType<typeof callLlmForSummary>>;
  try {
    result = await callLlmForSummary(creds, SYSTEM_PROMPT, userPrompt);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "LLM_BAD_JSON" || msg === "LLM_BAD_SHAPE") errLlmBadFormat();
    errLlmCallFailed(msg);
  }

  await summaryRepo.upsert({
    userId, noticeId,
    coreDeliverables: result.data.coreDeliverables,
    keyQualifications: result.data.keyQualifications,
    paymentCycle: result.data.paymentCycle,
    competitiveLandscape: result.data.competitiveLandscape,
    bidStrategy: result.data.bidStrategy,
    riskAlerts: result.data.riskAlerts,
    model: result.model,
    providerBaseUrl: creds.baseUrl,
    profileHash,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  });

  return toResult(null, false, result.model, result.inputTokens, result.outputTokens);
}

/** 流式入口：返回 AsyncIterable<string>，逐 token 推送 JSON 片段 */
export async function* streamAiSummary(
  pool: Pool,
  userId: number,
  noticeId: number,
): AsyncIterable<string> {
  const summaryRepo = new AiSummaryRepo(pool);

  // 先取当前企业画像并算指纹：画像变了，旧缓存即使有内容也必须重算。
  const supplier = await fetchSupplierProfile(pool, userId).catch(() => null);
  const profileHash = supplierProfileFingerprint(supplier);

  // 缓存命中且内容非空、且画像指纹一致才一次性推送完整 JSON；
  // 空/损坏记录（历史误存的空结果）或画像已变更，视为未命中并重新生成覆盖。
  const cached = await summaryRepo.find(userId, noticeId);
  if (cached && cached.profile_hash === profileHash && String(cached.core_deliverables || "").trim()) {
    const full = JSON.stringify({
      coreDeliverables: cached.core_deliverables || "",
      keyQualifications: cached.key_qualifications || "",
      paymentCycle: cached.payment_cycle || "",
      competitiveLandscape: cached.competitive_landscape || "",
      bidStrategy: cached.bid_strategy || "",
      riskAlerts: cached.risk_alerts || "",
    });
    yield full;
    return;
  }

  let creds;
  try {
    creds = await resolveLlmCredentials(pool, userId);
  } catch {
    yield JSON.stringify({ error: "LLM_NOT_CONFIGURED" });
    return;
  }

  const noticeBase = await fetchNoticeForPrompt(pool, noticeId);
  if (!noticeBase) { yield JSON.stringify({ error: "NOTICE_NOT_FOUND" }); return; }
  const notice = await enrichFromNotice(pool, noticeId, noticeBase);

  const attachmentsText = await extractAttachmentsText(notice.documents).catch(() => "");

  const userPrompt = buildUserPrompt(
    { ...notice, attachments_text: attachmentsText } as unknown as NoticePromptFields,
    supplier,
  );

  // 流式调用 LLM，逐 token yield；同时累积完整文本，结束后落库缓存。
  // 修复：此前流式路径不持久化，导致"开始分析"结果刷新后丢失、按钮复现。
  let accumulated = "";
  try {
    for await (const chunk of callLlmForSummaryStream(
      creds,
      SYSTEM_PROMPT,
      userPrompt,
    )) {
      accumulated += chunk;
      yield chunk;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    yield JSON.stringify({ error: msg });
    return;
  }

  // 持久化：解析累积文本为 6 维度并 upsert，使下次进入直接命中缓存。
  // 仅在解析出"有实际内容"的结果时落库——避免把 LLM 偶发的空/无效响应存成缓存，
  // 否则下次流式命中该空记录会"一闪而过"却无任何反馈。解析/落库失败静默降级。
  try {
    const data = parseAiSummaryResponse(accumulated);
    if (String(data.coreDeliverables || "").trim()) {
      await summaryRepo.upsert({
        userId,
        noticeId,
        coreDeliverables: data.coreDeliverables,
        keyQualifications: data.keyQualifications,
        paymentCycle: data.paymentCycle,
        competitiveLandscape: data.competitiveLandscape,
        bidStrategy: data.bidStrategy,
        riskAlerts: data.riskAlerts,
        model: creds.model,
        providerBaseUrl: creds.baseUrl,
        profileHash,
      });
    }
  } catch { /* 忽略：不影响已流式返回的内容 */ }
}

/** 保存用户 LLM 配置（api_key 加密后落库） */
export async function saveLlmConfig(
  pool: Pool,
  userId: number,
  providerName: string,
  baseUrl: string,
  apiKeyPlain: string,
  model: string,
): Promise<void> {
  const configRepo = new LlmConfigRepo(pool);
  const encrypted = encryptApiKey(apiKeyPlain);
  await configRepo.upsert(userId, providerName, baseUrl, encrypted, model);
}
