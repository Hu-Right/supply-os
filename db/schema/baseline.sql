-- db/schema/baseline.sql —— 全库结构基线（E2E 建表唯一来源，CI e2e job 按文件名序导入）
--
-- 生成方式：node --env-file=.env scripts/tools/dump-schema-baseline.mjs
-- 生成口径：仅 BASE TABLE，按表名升序，排除影子/备份表，剔除 AUTO_INCREMENT 计数。
--           源库共 183 张，导出 170 张，排除 13 张。
-- 目标内核：MySQL 8.0 / utf8mb4（服务端默认 collation utf8mb4_0900_ai_ci，
--   innodb_ft_min_token_size=3、ngram_token_size=2 均为 8.0 出厂值，无需额外启动参数）。
-- 注意：本文件只建结构、不含数据；业务数据的事实源是数据库本身，不入仓、不在代码里造。

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ── account_deletion_requests ──
CREATE TABLE `account_deletion_requests` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL COMMENT '申请注销的用户',
  `identifier` varchar(200) NOT NULL DEFAULT '' COMMENT '申请时账号标识（手机/邮箱快照，便于人工核验）',
  `reason` varchar(500) DEFAULT NULL COMMENT '用户填写的注销原因',
  `contact` varchar(200) DEFAULT NULL COMMENT '用户留的回联方式',
  `status` varchar(20) NOT NULL DEFAULT 'pending' COMMENT 'pending / processing / done / rejected',
  `cooling_until` datetime DEFAULT NULL COMMENT '冷静期结束时间；到期前不可执行注销',
  `blockers` varchar(500) DEFAULT NULL COMMENT '提交时阻塞项快照（未支付订单/未完成发票等），JSON 数组',
  `handled_by` varchar(100) DEFAULT NULL COMMENT '处理人',
  `handled_note` varchar(500) DEFAULT NULL COMMENT '处理说明（拒绝原因 / 执行结果）',
  `notified_at` datetime DEFAULT NULL COMMENT '结果通知发送时间；NULL=待通知',
  `notified_channel` varchar(16) DEFAULT NULL COMMENT 'email / sms / skipped',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_status_created` (`status`,`created_at`),
  KEY `idx_user` (`user_id`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='账号注销申请';

-- ── account_menu ──
CREATE TABLE `account_menu` (
  `account_id` int unsigned NOT NULL COMMENT 'accounts.id',
  `menu_id` int unsigned NOT NULL COMMENT 'sys_menu.menu_id',
  PRIMARY KEY (`account_id`,`menu_id`),
  KEY `idx_account_menu_menu` (`menu_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台角色权限表';

-- ── accounts ──
CREATE TABLE `accounts` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `username` varchar(50) NOT NULL COMMENT '登录名',
  `password_hash` varchar(200) NOT NULL,
  `display_name` varchar(100) NOT NULL COMMENT '显示姓名',
  `employee_id` int unsigned DEFAULT NULL COMMENT '关联 crm_employees.id',
  `employee_only` tinyint(1) NOT NULL DEFAULT '1' COMMENT '员工账号：1=只能访问本人考核接口，0=保留后台权限',
  `is_super` tinyint(1) NOT NULL DEFAULT '0' COMMENT '超管：恒有全部权限',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `session_version` int unsigned NOT NULL DEFAULT '0' COMMENT '登录会话版本：登录/强制下线 +1，旧 JWT 立即失效',
  `last_login_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`),
  UNIQUE KEY `employee_id` (`employee_id`),
  CONSTRAINT `fk_cmd_account_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='OS后台用户表';

-- ── api_keys ──
CREATE TABLE `api_keys` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `key_hash` char(64) NOT NULL COMMENT 'API Key SHA-256 哈希（不存明文）',
  `key_prefix` char(16) NOT NULL COMMENT 'Key 前缀，固定 16 位：supplyos_sk_ + 4 位 hex，仅用于列表辨认',
  `name` varchar(100) NOT NULL COMMENT '应用名称',
  `tier` enum('basic','pro') NOT NULL DEFAULT 'basic' COMMENT '套餐档位',
  `rate_limit_per_min` int NOT NULL DEFAULT '60' COMMENT '每分钟请求上限',
  `daily_quota` int NOT NULL DEFAULT '1000' COMMENT '每日调用配额',
  `status` enum('active','suspended','revoked') NOT NULL DEFAULT 'active',
  `expires_at` datetime DEFAULT NULL COMMENT '过期时间（NULL=永不过期）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_used_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_key_hash` (`key_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='外部API KEY';

-- ── api_usage ──
CREATE TABLE `api_usage` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `api_key_id` bigint unsigned NOT NULL,
  `endpoint` varchar(80) NOT NULL COMMENT '调用端点',
  `tier` enum('basic','pro') NOT NULL DEFAULT 'basic' COMMENT '消耗档位',
  `response_code` smallint NOT NULL DEFAULT '200' COMMENT 'HTTP 响应码',
  `ip_address` varchar(45) DEFAULT NULL COMMENT '调用方 IP',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_key_date` (`api_key_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='外部API获取的信息。';

-- ── auth_sessions ──
CREATE TABLE `auth_sessions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `account_id` int unsigned NOT NULL COMMENT 'accounts.id',
  `device_id` varchar(120) NOT NULL COMMENT '客户端持久 deviceId 或 UA+IP 指纹',
  `device_label` varchar(200) DEFAULT NULL COMMENT '可读设备标签（Windows · Chrome）',
  `ip` varchar(64) DEFAULT NULL,
  `user_agent` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_active_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `revoked_at` datetime DEFAULT NULL COMMENT '非空 = 已下线（腾退/登出/强制下线）',
  `revoked_reason` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_account_device` (`account_id`,`device_id`),
  KEY `idx_account_active` (`account_id`,`revoked_at`),
  KEY `idx_last_active` (`last_active_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台-设备会话表';

-- ── benefit_catalog ──
CREATE TABLE `benefit_catalog` (
  `benefit_code` varchar(64) NOT NULL COMMENT '权益稳定机器码，上线后不可改语义（如 notice_view）',
  `name_zh` varchar(120) NOT NULL COMMENT '权益中文名，官网矩阵行名与卡片 chip 文案唯一来源',
  `value_kind` enum('bool','enum','quota') NOT NULL COMMENT '取值类型，决定 crm_plan_benefits 哪个值列有值：bool/enum→value_level，quota→value_num',
  `level_dict` json DEFAULT NULL COMMENT '枚举行各层级业务含义（值=价格文档单元格原文），非枚举行恒为 NULL',
  `sort_order` int NOT NULL COMMENT '矩阵行全局唯一展示顺序；官网行序与价格体系文档 02 章一致',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`benefit_code`),
  UNIQUE KEY `uk_benefit_sort` (`sort_order`),
  CONSTRAINT `chk_enum_dict_v2` CHECK (((`value_kind` <> _utf8mb4'enum') or (`level_dict` is not null)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='权益目录表。';

-- ── benefit_quotas ──
CREATE TABLE `benefit_quotas` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `subscription_id` bigint unsigned DEFAULT NULL COMMENT 'FK crm_plan_subscriptions：额度随订阅生灭；NULL=普通用户池（免费档计量权益）',
  `subscription_pool_key` bigint GENERATED ALWAYS AS (ifnull(`subscription_id`,0)) STORED COMMENT '生成列：把普通用户池的 NULL 归一为 0，使其可参与唯一约束',
  `user_id` bigint unsigned NOT NULL COMMENT '额度持有用户：订阅池记主账号，普通用户池记本人',
  `benefit_code` varchar(64) NOT NULL COMMENT 'FK crm_benefit_catalog：本池计量哪种权益（计量型判据唯一为 value_kind=quota）',
  `quota_total` int NOT NULL COMMENT '总额度；-1=不限（不限行不记消耗）',
  `quota_used` int NOT NULL DEFAULT '0' COMMENT '已用量；quota_total=-1 时恒为 0',
  `period_starts_at` datetime NOT NULL COMMENT '池的发放代次起点=幂等锚点：订阅池取该订阅 started_at、普通用户池取 1970-01-01 终身哨兵；故意不给默认值——本列参与 uk_pool，写行级时间戳会让同池重发另开一行满额池',
  `status` enum('active','exhausted','frozen') NOT NULL DEFAULT 'active' COMMENT '仅 active 可扣减；扣满置 exhausted、退款/升级承接置 frozen；订阅过期由 crm_plan_subscriptions 表达，本表不设 expired',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pool` (`subscription_pool_key`,`user_id`,`benefit_code`,`period_starts_at`),
  KEY `idx_subscription` (`subscription_id`,`status`),
  KEY `fk_quota_benefit` (`benefit_code`),
  CONSTRAINT `fk_quota_benefit` FOREIGN KEY (`benefit_code`) REFERENCES `benefit_catalog` (`benefit_code`),
  CONSTRAINT `fk_quota_sub` FOREIGN KEY (`subscription_id`) REFERENCES `plan_subscriptions` (`id`),
  CONSTRAINT `chk_usage` CHECK ((`quota_used` between 0 and greatest(`quota_total`,0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='权益额度账本表。';

-- ── bid_award_winners ──
CREATE TABLE `bid_award_winners` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `award_id` bigint unsigned NOT NULL COMMENT '关联 crm_bid_awards.id',
  `winner_name` varchar(500) NOT NULL DEFAULT '' COMMENT '中标商名称（英文/原文）',
  `winner_country` varchar(100) DEFAULT NULL COMMENT '中标商所在国家',
  `winner_type` varchar(50) DEFAULT NULL COMMENT '中标商类型: supplier, consortium, ngo, government 等',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_award_id` (`award_id`),
  CONSTRAINT `fk_award_winners_award` FOREIGN KEY (`award_id`) REFERENCES `bid_awards` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='中标商信息表';

-- ── bid_awards ──
CREATE TABLE `bid_awards` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `source_platform` varchar(30) NOT NULL DEFAULT 'unicef' COMMENT '数据来源平台: unicef, ungm, who, undp, cn_gov, dgmarket 等',
  `source_url` varchar(2000) DEFAULT NULL COMMENT '原始页面/PDF 链接',
  `external_id` varchar(200) DEFAULT NULL COMMENT '来源平台的外部唯一标识（如 UNGM award ID）',
  `title` varchar(1000) NOT NULL DEFAULT '' COMMENT '中标项目名称',
  `reference` varchar(200) DEFAULT NULL COMMENT '招标编号 / 合同编号',
  `agency` varchar(200) DEFAULT NULL COMMENT '采购机构简称（如 UNICEF）',
  `agency_full` varchar(500) DEFAULT NULL COMMENT '采购机构全称',
  `country` varchar(100) DEFAULT NULL COMMENT '采购国家/地区',
  `award_date` date DEFAULT NULL COMMENT '中标公示日期',
  `contract_value` decimal(18,2) DEFAULT NULL COMMENT '合同金额（原始币种）',
  `contract_value_usd` decimal(18,2) DEFAULT NULL COMMENT '合同金额（美元换算）',
  `currency` varchar(10) DEFAULT 'USD' COMMENT '币种',
  `description` text COMMENT '中标项目描述（原文）',
  `source_notice_id` varchar(100) DEFAULT NULL COMMENT '关联的 crm_bid_notices.notice_id（如可匹配）',
  `raw_data` json DEFAULT NULL COMMENT '爬虫原始数据（JSON），便于回溯与重新解析',
  `crawl_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '爬取时间',
  `create_time` int unsigned DEFAULT NULL COMMENT 'Unix 时间戳（兼容 daily-sync 水位线）',
  `update_time` int unsigned DEFAULT NULL COMMENT 'Unix 时间戳（兼容 daily-sync 水位线）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_source_external` (`source_platform`,`external_id`),
  KEY `idx_award_date` (`award_date`),
  KEY `idx_agency` (`agency`),
  KEY `idx_country` (`country`),
  KEY `idx_update_time` (`update_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='已中标数据';

-- ── bid_notices ──
CREATE TABLE `bid_notices` (
  `id` int NOT NULL AUTO_INCREMENT,
  `notice_id` varchar(100) DEFAULT NULL,
  `reference` varchar(255) DEFAULT NULL COMMENT 'reference no',
  `title` varchar(500) DEFAULT NULL,
  `notice_type` varchar(500) DEFAULT NULL,
  `agency` varchar(255) DEFAULT NULL,
  `country` varchar(500) DEFAULT NULL,
  `deadline` varchar(50) DEFAULT NULL,
  `deadline_ts` bigint DEFAULT NULL,
  `url` varchar(512) DEFAULT NULL,
  `description` longtext,
  `contacts` json DEFAULT NULL,
  `external_links` json DEFAULT NULL,
  `procurement_files` json DEFAULT NULL,
  `industry` varchar(100) DEFAULT NULL,
  `converted_opp_id` bigint DEFAULT NULL,
  `create_time` bigint DEFAULT NULL,
  `update_time` bigint DEFAULT NULL,
  `documents` json DEFAULT NULL COMMENT 'UNGM内部文档链接',
  `registration_level` varchar(100) DEFAULT NULL,
  `agency_full` varchar(500) DEFAULT NULL,
  `estimated_value` varchar(200) DEFAULT NULL COMMENT '预算/金额提取',
  `currency` varchar(10) DEFAULT 'CNY' COMMENT 'RFQ预算币种',
  `published_date` varchar(50) DEFAULT NULL COMMENT '发布日期',
  `rfq_status` varchar(20) DEFAULT NULL COMMENT 'RFQ状态: draft, published, closed',
  `rfq_reject_reason` varchar(500) DEFAULT NULL COMMENT 'RFQ审核驳回原因（后台填写）',
  `beneficiary_countries` varchar(500) DEFAULT NULL COMMENT '受益国家',
  `organization` varchar(500) DEFAULT NULL,
  `key_contacts` varchar(255) DEFAULT NULL,
  `deadline_sec` bigint GENERATED ALWAYS AS (if((`deadline_ts` > 100000000000),floor((`deadline_ts` / 1000)),`deadline_ts`)) STORED,
  `is_featured` tinyint(1) NOT NULL DEFAULT '0',
  `budget_confidential` tinyint(1) DEFAULT '0' COMMENT '预算是否保密（1=前端显示"预算保密"）',
  `delivery_address` varchar(255) DEFAULT NULL COMMENT '详细交付地址',
  `incoterm` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT '贸易术语: EXW/FOB/CIF/DDP 等',
  `delivery_time` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT '交付时间要求',
  `payment_terms` varchar(255) DEFAULT NULL COMMENT '付款方式',
  `supplier_reqs` varchar(500) DEFAULT NULL COMMENT 'RFQ供应商资质要求',
  `visibility` varchar(16) DEFAULT 'public' COMMENT '可见性: public=公开, targeted=定向',
  `contact_name` varchar(192) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT '联系人姓名',
  `contact_email` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT '联系邮箱',
  `contact_phone` varchar(63) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT '联系电话',
  `user_id` bigint unsigned DEFAULT NULL COMMENT '创建者用户ID（平台发布）',
  `entry_source` varchar(20) NOT NULL DEFAULT 'crawl' COMMENT '数据来源: crawl, platform, api',
  `province_name` varchar(50) DEFAULT NULL COMMENT '交付省份（RFQ国内用）',
  `category_code` varchar(24) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT 'RFQ 品目分类（UGT 最深节点码；旧字典退役后的承接位，category_l1_id/l2_id 停写）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notice_source` (`notice_id`),
  KEY `idx_agency` (`agency`),
  KEY `idx_notice_type` (`notice_type`),
  KEY `idx_deadline_sec` (`deadline_sec`),
  KEY `idx_bid_notices_featured` (`is_featured`),
  KEY `idx_bid_notices_country` (`country`),
  KEY `idx_entry_source` (`entry_source`,`notice_type`),
  KEY `idx_create_time` (`create_time`),
  KEY `idx_bid_notices_converted_opp` (`converted_opp_id`),
  KEY `idx_update_time` (`update_time`),
  FULLTEXT KEY `ft_notices_search` (`title`,`reference`,`description`) /*!50100 WITH PARSER `ngram` */ ,
  FULLTEXT KEY `ft_notices_en` (`title`,`reference`),
  FULLTEXT KEY `ft_notices_desc` (`description`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='招标公告表。';

-- ── bidding_guide ──
CREATE TABLE `bidding_guide` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `platform_id` int unsigned DEFAULT NULL COMMENT '关联 platform.id；NULL=独立入口',
  `name` varchar(120) NOT NULL COMMENT '网站名 / 平台展示名',
  `role` tinyint NOT NULL DEFAULT '3' COMMENT '1=发布站 2=注册站 3=投标站 4=结果站 5=其他',
  `url` varchar(300) NOT NULL DEFAULT '' COMMENT '网站入口地址',
  `guide_file` varchar(200) DEFAULT NULL COMMENT '指南文件名（upload_files.filename）',
  `guide_title` varchar(160) DEFAULT NULL COMMENT '指南标题（默认取文件名，可改中文名）',
  `guide_size` int unsigned NOT NULL DEFAULT '0' COMMENT '指南文件字节数',
  `price_cents` int unsigned NOT NULL DEFAULT '0' COMMENT '单篇售价（分）；0=免费',
  `currency` char(3) NOT NULL DEFAULT 'CNY' COMMENT '币种 ISO 4217',
  `verified_at` date DEFAULT NULL COMMENT '指南最后核对日期',
  `status` tinyint NOT NULL DEFAULT '0' COMMENT '0=草稿 1=已发布',
  `sort_no` int NOT NULL DEFAULT '0' COMMENT '同组内排序，越小越前',
  `remark` varchar(300) DEFAULT NULL COMMENT '一句话说明',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_bidding_guide_platform` (`platform_id`),
  KEY `idx_bidding_guide_list` (`status`,`sort_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='投标网站与操作指南';

-- ── buyer ──
CREATE TABLE `buyer` (
  `buyer_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `entity_key` char(64) NOT NULL,
  `canonical_name` varchar(500) NOT NULL,
  `country_code` char(2) DEFAULT NULL,
  `buyer_group` varchar(100) DEFAULT NULL,
  `name_zh` varchar(500) DEFAULT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'active',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `canonical_norm` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL,
  `norm_version` smallint NOT NULL DEFAULT '2',
  PRIMARY KEY (`buyer_id`),
  UNIQUE KEY `uk_buyer_entity_key` (`entity_key`),
  UNIQUE KEY `uk_buyer_norm` (`country_code`,`canonical_norm`),
  KEY `idx_buyer_country` (`country_code`),
  KEY `idx_buyer_name` (`canonical_name`(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='买家实体主数据';

-- ── buyer_alias ──
CREATE TABLE `buyer_alias` (
  `alias_key` char(64) NOT NULL,
  `buyer_id` bigint unsigned NOT NULL,
  `alias` varchar(500) NOT NULL,
  `country_code` char(2) DEFAULT NULL,
  `source` varchar(50) NOT NULL DEFAULT 'notice',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `norm_key` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL,
  `norm_version` smallint NOT NULL DEFAULT '2',
  PRIMARY KEY (`alias_key`),
  UNIQUE KEY `uk_alias_norm` (`country_code`,`norm_key`),
  KEY `idx_buyer_alias_buyer` (`buyer_id`),
  KEY `idx_buyer_alias_name` (`alias`(191))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='买家实体别名';

-- ── buyer_candidate ──
CREATE TABLE `buyer_candidate` (
  `candidate_key` char(64) NOT NULL,
  `country_code` char(2) DEFAULT NULL,
  `raw_name` varchar(500) NOT NULL,
  `normalized_name` varchar(500) NOT NULL,
  `occurrence_count` int unsigned NOT NULL DEFAULT '1',
  `first_seen_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `last_seen_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `status` varchar(20) NOT NULL DEFAULT 'pending',
  `suggested_buyer_id` bigint unsigned DEFAULT NULL,
  `norm_key` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL,
  PRIMARY KEY (`candidate_key`),
  KEY `idx_buyer_candidate_status` (`status`),
  KEY `idx_buyer_candidate_name` (`normalized_name`(191)),
  KEY `idx_candidate_norm` (`country_code`,`norm_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='买家未命中候选';

-- ── channel_partners ──
CREATE TABLE `channel_partners` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL COMMENT '主体名称 / 联系人姓名',
  `phone` varchar(32) NOT NULL DEFAULT '' COMMENT '主体手机号',
  `invite_code` varchar(32) NOT NULL COMMENT '唯一邀请码，CH- 前缀',
  `is_active` tinyint(1) NOT NULL DEFAULT '1' COMMENT '0=停用，门户注册校验即拒',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_channel_partner_name` (`name`),
  UNIQUE KEY `uk_channel_invite_code` (`invite_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='渠道商邀请码';

-- ── chat_agent_presence ──
CREATE TABLE `chat_agent_presence` (
  `agent_uid` int unsigned NOT NULL,
  `agent_email` varchar(190) NOT NULL DEFAULT '',
  `status` enum('online','busy','away','offline') NOT NULL DEFAULT 'offline',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`agent_uid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='客服在线状态（P1 自动分配）';

-- ── chat_canned_replies ──
CREATE TABLE `chat_canned_replies` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `owner_uid` int unsigned DEFAULT NULL,
  `owner_email` varchar(190) DEFAULT NULL,
  `title` varchar(100) NOT NULL DEFAULT '',
  `content` text NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_canned_owner` (`owner_uid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='客服快捷回复/常用语（P1）';

-- ── chat_messages ──
CREATE TABLE `chat_messages` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `session_id` bigint unsigned NOT NULL COMMENT '所属会话 ID',
  `role` enum('customer','ai','agent') NOT NULL COMMENT '消息角色: customer=客户, ai=AI助手, agent=运营经理',
  `content` text NOT NULL COMMENT '消息正文',
  `metadata` json DEFAULT NULL COMMENT '扩展元数据（AI 意图、置信度等）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_session_id` (`session_id`),
  KEY `idx_session_created` (`session_id`,`created_at`),
  KEY `idx_role` (`role`),
  CONSTRAINT `fk_chat_msg_session` FOREIGN KEY (`session_id`) REFERENCES `chat_sessions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── chat_sessions ──
CREATE TABLE `chat_sessions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL,
  `customer_id` varchar(64) NOT NULL COMMENT '客户标识（用户 ID 或匿名 session）',
  `customer_name` varchar(128) DEFAULT NULL COMMENT '客户名称',
  `lead_id` varchar(64) DEFAULT NULL COMMENT '关联的 Lead ID（如有）',
  `agent_id` varchar(64) DEFAULT NULL COMMENT '接管的运营经理用户 ID',
  `agent_email` varchar(255) DEFAULT NULL COMMENT '运营经理邮箱',
  `assigned_uid` int unsigned DEFAULT NULL,
  `assigned_at` datetime DEFAULT NULL,
  `status` enum('waiting','active','closed') NOT NULL DEFAULT 'waiting' COMMENT '会话状态: waiting=等待接入, active=已接入, closed=已关闭',
  `mode` enum('ai','human','hybrid') NOT NULL DEFAULT 'ai' COMMENT '当前模式: ai=AI自动, human=人工, hybrid=混合',
  `ai_handled_count` int unsigned NOT NULL DEFAULT '0' COMMENT 'AI 自动回复次数',
  `locale` varchar(8) NOT NULL DEFAULT 'en' COMMENT '客户语言偏好',
  `ai_summary` text COMMENT 'AI 生成的对话摘要（转人工时传递上下文）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `accepted_at` datetime DEFAULT NULL COMMENT '人工接入时间',
  `closed_at` datetime DEFAULT NULL COMMENT '会话关闭时间',
  `last_message_at` datetime DEFAULT NULL COMMENT '最后消息时间',
  `satisfaction` tinyint unsigned DEFAULT NULL COMMENT '1-5 星',
  `satisfaction_tag` varchar(190) DEFAULT NULL,
  `satisfaction_comment` varchar(500) DEFAULT NULL,
  `rated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_status` (`status`),
  KEY `idx_customer_id` (`customer_id`),
  KEY `idx_agent_id` (`agent_id`),
  KEY `idx_created_at` (`created_at`),
  KEY `idx_assigned_uid` (`assigned_uid`),
  KEY `idx_user_id` (`user_id`),
  KEY `idx_status_created` (`status`,`created_at`),
  KEY `idx_status_assigned` (`status`,`assigned_at`),
  KEY `idx_status_agent` (`status`,`agent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── collector_node ──
CREATE TABLE `collector_node` (
  `node_id` varchar(80) NOT NULL COMMENT '采集节点 ID（DC_RUNNER_ID，缺省 hostname）',
  `owner` varchar(64) DEFAULT NULL COMMENT '节点负责人（DC_RUNNER_OWNER）',
  `hostname` varchar(128) NOT NULL COMMENT '机器/容器 hostname',
  `version` varchar(40) DEFAULT NULL COMMENT '采集器版本',
  `state` varchar(16) NOT NULL DEFAULT 'idle' COMMENT 'running=采集运行中 / idle=在线空闲 / offline=已正常停机',
  `current_run_id` varchar(80) DEFAULT NULL COMMENT '运行中的 run_id',
  `started_at` bigint NOT NULL COMMENT '进程启动时间（epoch 秒）',
  `last_heartbeat_at` bigint NOT NULL COMMENT '最近一次心跳时间（epoch 秒）',
  `last_run_at` bigint DEFAULT NULL COMMENT '最近一次采集运行结束时间（epoch 秒）',
  `created_at` bigint NOT NULL COMMENT '首次登记时间（epoch 秒）',
  `updated_at` bigint NOT NULL COMMENT '最近更新时间（epoch 秒）',
  PRIMARY KEY (`node_id`),
  KEY `idx_collector_node_heartbeat` (`last_heartbeat_at`),
  KEY `idx_collector_node_owner` (`owner`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='采集节点心跳：来源管理据此显示哪台机器在线、最近是否在采集';

-- ── commodity_backbone ──
CREATE TABLE `commodity_backbone` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(16) NOT NULL COMMENT '树码 UGT-B-<2/4/6/8/10位>，码长即层级：1大类 2中类 3小类 4子类 5品目',
  `parent_code` varchar(16) NOT NULL DEFAULT '' COMMENT '父节点码；大类行为空串（大类之上不再有层）',
  `level` tinyint NOT NULL COMMENT '层级 1~5，必须与 code 去前缀后的长度一致（门禁 BB1 卡）',
  `name_zh` varchar(300) NOT NULL COMMENT '中文名；与 crm_commodity_nodes.name_zh 同宽（实测类名有超 100 字的）',
  `name_en` varchar(300) NOT NULL DEFAULT '' COMMENT '英文名；界面文案走 locale，本列供运维对账与缺中文时兜底',
  `sort` int NOT NULL COMMENT '同父内稳定顺序，按公告量降序固化，不随每日量漂移',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '1=启用 0=停用（停用不删行，保留历史归属）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`),
  KEY `idx_parent` (`parent_code`),
  KEY `idx_level` (`level`),
  KEY `idx_commodity_status_level` (`status`,`level`),
  KEY `idx_commodity_status_codelen` (`status`,(length(`code`)),`code`),
  FULLTEXT KEY `ft_backbone_names` (`name_zh`,`name_en`) /*!50100 WITH PARSER `ngram` */ 
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='五级品目树。';

-- ── consent_log ──
CREATE TABLE `consent_log` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '流水主键（无业务语义，仅定位单条留痕）',
  `user_id` bigint unsigned DEFAULT NULL COMMENT '同意人 ID（crm_users.id）；已删用户/匿名化留痕行保持 NULL，属预期非孤儿',
  `consent_type` varchar(32) NOT NULL COMMENT '同意事项：terms=用户条款 / privacy=隐私政策 / marketing=营销 / cookie=Cookie / llm_outbound_data=AI 数据出站授权',
  `document_version` varchar(20) NOT NULL COMMENT '被同意的协议版本号（合规举证核心：证明他同意的是当时那一版）',
  `action` varchar(16) NOT NULL COMMENT '本次动作：agree=同意 / withdraw=撤回 / re-agree=重新同意；append-only，当前生效态取该 (user_id, consent_type) 最新一行',
  `ip_address` varchar(45) DEFAULT NULL COMMENT '同意时客户端 IP（取自 x-forwarded-for 首段，属可伪造的弱证据，保留期为合规策略项）',
  `user_agent` varchar(512) DEFAULT NULL COMMENT '同意时浏览器/设备标识（同为弱证据，辅助还原同意场景）',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP COMMENT '落库时间 = 服务端记录到的同意时间（本表唯一时间事实源）',
  PRIMARY KEY (`id`),
  KEY `idx_consent_type` (`consent_type`),
  KEY `idx_consent_log_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='协议同意审计日志。';

-- ── country_aliases ──
CREATE TABLE `country_aliases` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `canonical` varchar(100) NOT NULL COMMENT '国家标准英文名（归一锚点）',
  `country_code` char(2) DEFAULT NULL COMMENT 'ISO 3166-1 alpha-2，对齐 supplier.country_code / 国旗；region/invalid 为 NULL',
  `alias` varchar(255) NOT NULL COMMENT '别名/变体（匹配键）',
  `normalized_alias` varchar(255) GENERATED ALWAYS AS (upper(trim(`alias`))) STORED,
  `kind` enum('country','region','invalid') NOT NULL DEFAULT 'country' COMMENT 'country=真国家(可下拉) / region=区域聚合(排除) / invalid=非国家脏值(排除)',
  `name_i18n` json DEFAULT NULL COMMENT '多语言展示名{zh,en}',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `source_ref` varchar(255) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_normalized_alias` (`normalized_alias`),
  KEY `idx_canonical` (`canonical`),
  KEY `idx_code` (`country_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='国家归一化';

-- ── eco_partner ──
CREATE TABLE `eco_partner` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `slug` varchar(64) NOT NULL COMMENT '稳定标识（API/运营定位用）',
  `name` varchar(120) NOT NULL COMMENT '展示名（中文）',
  `name_en` varchar(160) DEFAULT NULL COMMENT '展示名（英文/原文）',
  `category` varchar(32) NOT NULL COMMENT '类目：compliance 合规准入 / fulfillment 履约交付 / after-sales 售后服务 / localization 本地化运营',
  `scope` varchar(300) NOT NULL DEFAULT '' COMMENT '服务能力简述（中文）',
  `scope_en` varchar(600) DEFAULT NULL COMMENT '服务能力简述（英文，空则读侧回退 scope）',
  `detail` text COMMENT '服务详情（纯文本段落，仅 live 态透出展示；未出方案为空）',
  `regions` varchar(200) NOT NULL DEFAULT '' COMMENT '覆盖区域（中文展示文案）',
  `regions_en` varchar(400) DEFAULT NULL COMMENT '覆盖区域（英文，空则读侧回退 regions）',
  `logo_url` varchar(300) DEFAULT NULL COMMENT '企业 logo 地址（空则前端首字母块兜底）',
  `featured` tinyint(1) NOT NULL DEFAULT '0' COMMENT '锚定位伙伴（伙伴墙头部大卡，通用位不写死任何一家）',
  `status` varchar(16) NOT NULL DEFAULT 'in-talks' COMMENT 'in-talks 洽谈中 / onboarding 已签约筹备 / live 已上架 / suspended 下架',
  `sort_weight` int NOT NULL DEFAULT '0' COMMENT '同态排序权重（大者靠前）',
  `contact_internal` varchar(300) DEFAULT NULL COMMENT '内部对接联系人（仅运营用，永不出网）',
  `listed_at` datetime DEFAULT NULL COMMENT '上架时间（置 live 时由运营回填）',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_eco_partner_slug` (`slug`),
  KEY `idx_eco_partner_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='第三方服务生态';

-- ── email_accounts ──
CREATE TABLE `email_accounts` (
  `id` int NOT NULL AUTO_INCREMENT,
  `account_name` varchar(100) NOT NULL COMMENT '账号别名',
  `provider` varchar(30) NOT NULL DEFAULT 'custom' COMMENT 'sendgrid/mailgun/ses/aliyun/tencent/custom',
  `smtp_host` varchar(200) NOT NULL DEFAULT '' COMMENT 'SMTP主机',
  `smtp_port` smallint NOT NULL DEFAULT '587' COMMENT 'SMTP端口',
  `smtp_encryption` varchar(10) NOT NULL DEFAULT 'tls' COMMENT 'tls/ssl/none',
  `smtp_user` varchar(200) NOT NULL DEFAULT '' COMMENT 'SMTP用户名/API Key',
  `smtp_pass` varchar(500) NOT NULL DEFAULT '' COMMENT 'SMTP密码(AES加密)',
  `smtp_proxy` varchar(100) DEFAULT NULL COMMENT 'SOCKS5代理 格式: 127.0.0.1:7890，留空不使用代理',
  `sender_name` varchar(100) NOT NULL DEFAULT '' COMMENT '发件人显示名',
  `sender_email` varchar(200) NOT NULL DEFAULT '' COMMENT '发件人邮箱',
  `reply_to` varchar(200) DEFAULT NULL COMMENT '回复地址',
  `imap_host` varchar(200) NOT NULL DEFAULT '' COMMENT 'IMAP主机',
  `imap_port` smallint NOT NULL DEFAULT '993' COMMENT 'IMAP端口',
  `imap_encryption` varchar(10) NOT NULL DEFAULT 'ssl' COMMENT 'ssl/tls/none',
  `imap_folder` varchar(100) NOT NULL DEFAULT 'INBOX' COMMENT '监听收件箱',
  `sync_enabled` tinyint(1) NOT NULL DEFAULT '1' COMMENT '是否开启收件同步',
  `last_sync_at` int DEFAULT NULL COMMENT '最后同步时间',
  `last_sync_uid` int DEFAULT '0' COMMENT '最后同步的IMAP UID',
  `daily_limit` int NOT NULL DEFAULT '500' COMMENT '每日上限',
  `today_sent` int NOT NULL DEFAULT '0' COMMENT '今日已发',
  `last_reset_date` date DEFAULT NULL COMMENT '今日发送量最后重置日期',
  `warmup_stage` tinyint(1) NOT NULL DEFAULT '0' COMMENT '暖机阶段0-5',
  `status` tinyint(1) NOT NULL DEFAULT '1' COMMENT '1正常 0停用 2超配额 3连接失败',
  `last_check_at` int DEFAULT NULL COMMENT '最后检测时间',
  `last_error` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `is_default` tinyint(1) NOT NULL DEFAULT '0' COMMENT '是否默认账号',
  `remark` varchar(255) DEFAULT NULL COMMENT '备注',
  `config` text COMMENT '账号级配置 JSON（自动回复等）',
  `creator_id` int NOT NULL DEFAULT '0',
  `tenant_id` int NOT NULL DEFAULT '0',
  `create_time` int DEFAULT NULL,
  `update_time` int DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_status` (`status`),
  KEY `idx_tenant` (`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='Email发件账号表';

-- ── email_templates ──
CREATE TABLE `email_templates` (
  `id` int NOT NULL,
  `tpl_name` varchar(200) DEFAULT NULL,
  `category` varchar(50) DEFAULT NULL COMMENT 'outreach/followup/greeting/promotion/common',
  `subject` varchar(500) DEFAULT NULL COMMENT '标题模板，{var} 占位',
  `body_html` mediumtext,
  `body_text` text,
  `variables` text COMMENT '变量定义 JSON：{name:说明}',
  `status` tinyint DEFAULT '1' COMMENT '1 启用 0 停用',
  `creator_id` int DEFAULT NULL,
  `tenant_id` int DEFAULT NULL,
  `create_time` int DEFAULT NULL,
  `update_time` int DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='邮件模板库';

-- ── email_unsubscribe ──
CREATE TABLE `email_unsubscribe` (
  `id` int NOT NULL AUTO_INCREMENT,
  `email` varchar(200) NOT NULL COMMENT '退订邮箱',
  `reason` varchar(50) NOT NULL DEFAULT 'manual' COMMENT 'manual/bounce_hard/bounce_soft/complaint/unsubscribe_link',
  `source_task_id` int DEFAULT NULL COMMENT '来源任务ID',
  `unsubscribe_at` int DEFAULT NULL,
  `tenant_id` int NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_email_tenant` (`email`(100),`tenant_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='退订黑名单表';

-- ── employees ──
CREATE TABLE `employees` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL COMMENT '员工姓名',
  `employee_no` varchar(50) DEFAULT NULL COMMENT '工号',
  `department` varchar(100) DEFAULT NULL COMMENT '部门',
  `hire_date` date DEFAULT NULL COMMENT '入职日期',
  `email` varchar(100) DEFAULT NULL COMMENT '邮箱',
  `phone` varchar(20) DEFAULT NULL COMMENT '手机号',
  `is_active` tinyint(1) NOT NULL DEFAULT '1' COMMENT '是否在职',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  `invitation_code` varchar(20) DEFAULT NULL COMMENT '员工邀请码',
  `department_name` varchar(60) DEFAULT NULL COMMENT '所属部门（考核表头用，仅文本，不建部门体系）',
  `leader_id` int unsigned DEFAULT NULL COMMENT '直接上级 employees.id（绩效审核范围）',
  `perf_base_salary` decimal(10,2) DEFAULT NULL COMMENT '月度绩效工资基数（元）',
  `perf_group_id` int unsigned DEFAULT NULL COMMENT '所属考核组 perf_group.id；NULL=按模板全员生成',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_employee_no` (`employee_no`),
  UNIQUE KEY `invitation_code` (`invitation_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='有KPI要求的员工';

-- ── ext_code_catalog ──
CREATE TABLE `ext_code_catalog` (
  `code_system` varchar(16) NOT NULL COMMENT 'cpv / unspsc / okpd2 / catmat / ncm / naics',
  `code` varchar(32) NOT NULL COMMENT '外部码，逐字保真',
  `parent_code` varchar(32) DEFAULT NULL COMMENT '父码（用于前缀回退与层级展示）',
  `level` tinyint NOT NULL COMMENT '外部体系内层级',
  `name_orig` varchar(500) DEFAULT NULL COMMENT '原文名称',
  `name_zh` varchar(500) DEFAULT NULL COMMENT '中文名称（未翻译为空）',
  `vocab_version` varchar(16) NOT NULL COMMENT '词表版本，如 unspsc-2024',
  PRIMARY KEY (`code_system`,`code`),
  KEY `idx_parent` (`code_system`,`parent_code`),
  KEY `idx_ext_code_system_level` (`code_system`,`level`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='外部分类码词表（只描述外部世界，不含 UGT 判断）';

-- ── ext_code_system ──
CREATE TABLE `ext_code_system` (
  `code_system` varchar(16) NOT NULL,
  `name_zh` varchar(100) NOT NULL,
  `vocab_version` varchar(32) DEFAULT NULL,
  `status` enum('mapped','blank','unavailable','not_code') NOT NULL,
  `note` varchar(500) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`code_system`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='外部分类码体系登记：状态与口径';

-- ── feasibility_reports ──
CREATE TABLE `feasibility_reports` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `notice_pk` bigint unsigned NOT NULL COMMENT '公告业务主键',
  `enterprise_id` bigint unsigned NOT NULL COMMENT '企业主体',
  `input_hash` char(64) NOT NULL COMMENT '输入快照 hash（公告+要求项版本+能力快照）',
  `report_json` json NOT NULL COMMENT '报告本体（verdict/gaps/matrix/unknowns/aiAdvice）',
  `prompt_version` varchar(64) NOT NULL COMMENT '生成 prompt 版本',
  `model` varchar(64) DEFAULT NULL COMMENT '生成所用模型（BYOK）',
  `status` varchar(16) NOT NULL DEFAULT 'ready' COMMENT 'queued/generating/ready/failed',
  `reviewed_by` bigint unsigned DEFAULT NULL COMMENT '人工复核人 user_id',
  `reviewed_at` datetime DEFAULT NULL COMMENT '人工复核时间',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_report_notice_enterprise_hash` (`notice_pk`,`enterprise_id`,`input_hash`),
  KEY `idx_report_enterprise` (`enterprise_id`,`created_at`),
  KEY `idx_report_notice` (`notice_pk`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告详情页：投标可行性报告';

-- ── industry_belt ──
CREATE TABLE `industry_belt` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(200) NOT NULL COMMENT '集群名称（如 苏州市纳米新材料集群）',
  `program` tinyint unsigned NOT NULL DEFAULT '1' COMMENT '名录：1=国家先进制造业集群 2=中小企业特色产业集群',
  `batch` varchar(50) DEFAULT NULL COMMENT '认定批次（如 2022第一批）',
  `batch_year` smallint unsigned DEFAULT NULL COMMENT '认定年度（如 2022）',
  `valid_from` date DEFAULT NULL COMMENT '有效期起（认定年度 1 月 1 日）',
  `valid_until` date DEFAULT NULL COMMENT '有效期止（特色集群认定年+3 年 12-31；空=长期）',
  `province` varchar(50) NOT NULL DEFAULT '' COMMENT '集群所在省份（跨省联合体留空，见 coverage_provinces）',
  `city` varchar(50) DEFAULT NULL COMMENT '集群所在城市',
  `district` varchar(50) DEFAULT NULL COMMENT '区县（县域/区级集群；从官方名单名称解析）',
  `industry_summary` varchar(500) DEFAULT NULL COMMENT '主导产业描述（官方名单口径）',
  `industry_codes` json DEFAULT NULL COMMENT '关联 UGT-I 行业码数组（供与行业筛选联动）',
  `source_org` varchar(100) DEFAULT NULL COMMENT '认定机构（工业和信息化部/省工信厅）',
  `source_url` varchar(500) DEFAULT NULL COMMENT '名单公告链接',
  `source_checked_at` datetime DEFAULT NULL COMMENT '来源核对时间',
  `coverage_provinces` json DEFAULT NULL COMMENT '跨省联合体覆盖省份数组',
  `coverage_cities` json DEFAULT NULL COMMENT '跨市联合体覆盖城市数组',
  `aliases` json DEFAULT NULL COMMENT '更名/简称数组（匹配历史名称）',
  `status` tinyint unsigned NOT NULL DEFAULT '1' COMMENT '1=启用 0=停用',
  `promoted_to` tinyint unsigned DEFAULT NULL COMMENT '晋级去向 program（省级→国家级时=2；空=未晋级）',
  `sort` int NOT NULL DEFAULT '0' COMMENT '排序权重（小在前）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_belt_program_prov_name` (`program`,`province`,`name`),
  KEY `idx_belt_status_sort` (`status`,`sort`),
  KEY `idx_belt_province` (`province`),
  KEY `idx_belt_valid` (`status`,`valid_until`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='产业带名录（国家级产业集群口径）';

-- ── industry_nodes ──
CREATE TABLE `industry_nodes` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(40) NOT NULL COMMENT '行业码 UGT-I- + 定长分层数字（门类2位/大类4位/中类6位/小类与自研8位），码长即层级',
  `level` varchar(20) NOT NULL COMMENT 'section|division|group|subclass|extension',
  `parent_code` varchar(40) DEFAULT NULL,
  `name_zh` varchar(300) DEFAULT NULL COMMENT '国标官方中文名（含第1号修改单）',
  `name_en` varchar(300) DEFAULT NULL COMMENT 'ISIC Rev.4 官方英文，经国标附录C 对照定锚',
  `description` text COMMENT '国标官方释义',
  `status` tinyint NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_code` (`code`),
  KEY `idx_level` (`level`),
  KEY `idx_parent` (`parent_code`),
  KEY `idx_industry_status_level` (`status`,`level`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='行业树';

-- ── invitation ──
CREATE TABLE `invitation` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `candidate_id` bigint unsigned NOT NULL,
  `batch_id` bigint unsigned NOT NULL,
  `supplier_id` bigint NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `reco_family` varchar(64) DEFAULT NULL,
  `top_notice_pks` json DEFAULT NULL,
  `send_status` varchar(20) NOT NULL DEFAULT 'pending',
  `message_id` varchar(255) DEFAULT NULL,
  `tracking_token` varchar(64) DEFAULT NULL,
  `account_id` int DEFAULT NULL,
  `sent_at` datetime DEFAULT NULL,
  `error` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_candidate` (`candidate_id`),
  KEY `idx_send_status` (`send_status`),
  KEY `idx_batch` (`batch_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台：邀约发送队列';

-- ── invoice_requests ──
CREATE TABLE `invoice_requests` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL COMMENT '申请人 users.id',
  `order_nos` varchar(2000) NOT NULL COMMENT '关联订单号，逗号分隔（合并开票时多条）',
  `amount` decimal(10,2) NOT NULL COMMENT '可开票金额（实付含税合计）',
  `invoice_type` varchar(16) NOT NULL DEFAULT 'normal' COMMENT 'normal=电子普通发票 / special=增值税专用发票',
  `title` varchar(200) NOT NULL COMMENT '发票抬头（企业实名主体）',
  `tax_no` varchar(40) DEFAULT NULL COMMENT '统一社会信用代码/税号',
  `email` varchar(160) NOT NULL COMMENT '接收邮箱',
  `address_phone` varchar(300) DEFAULT NULL COMMENT '注册地址与电话（专票必填）',
  `buyer_type` varchar(16) NOT NULL DEFAULT 'enterprise' COMMENT '购买方类型：enterprise 企业 / personal 个人',
  `phone` varchar(40) DEFAULT NULL COMMENT '购买方联系电话',
  `bank_name` varchar(200) DEFAULT NULL COMMENT '开户行（专票）',
  `bank_account` varchar(100) DEFAULT NULL COMMENT '银行账号（专票）',
  `status` varchar(16) NOT NULL DEFAULT 'pending' COMMENT 'pending 待开票 / issuing 开票中 / issued 已开具 / void 作废 / red_flushed 已红冲',
  `issue_channel` varchar(16) NOT NULL DEFAULT 'manual' COMMENT '开具渠道：manual 人工 / api 第三方平台',
  `provider` varchar(32) DEFAULT NULL COMMENT '第三方开票平台标识（api 渠道）',
  `provider_request_id` varchar(100) DEFAULT NULL COMMENT '第三方平台请求/单据号（api 渠道幂等回查）',
  `invoice_no` varchar(64) DEFAULT NULL COMMENT '发票号码',
  `invoice_file_url` varchar(500) DEFAULT NULL COMMENT '发票文件鉴权下载地址',
  `file_type` varchar(10) DEFAULT NULL COMMENT '发票文件类型：pdf / ofd / xml',
  `issued_at` datetime DEFAULT NULL COMMENT '开具时间',
  `operator_id` bigint unsigned DEFAULT NULL COMMENT '经办人 users.id（人工渠道）',
  `red_flush_of` bigint unsigned DEFAULT NULL COMMENT '红冲关联的原申请单 id',
  `reject_reason` varchar(500) DEFAULT NULL COMMENT '驳回/作废原因',
  `remark` varchar(500) DEFAULT NULL COMMENT '财务处理备注',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '申请时间',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  KEY `idx_invoice_requests_user_status` (`user_id`,`status`),
  KEY `idx_invoice_requests_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='发票申请表';

-- ── link ──
CREATE TABLE `link` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL COMMENT '链接显示名称',
  `title` varchar(100) NOT NULL DEFAULT '' COMMENT '链接名称',
  `url` varchar(255) NOT NULL DEFAULT '' COMMENT '链接URL',
  `icon` varchar(50) NOT NULL DEFAULT '' COMMENT 'iconfont 图标 class 名',
  `sort_order` int NOT NULL DEFAULT '0' COMMENT '排序权重（越小越靠前）',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '1=启用 0=禁用',
  `thumb` varchar(255) NOT NULL DEFAULT '' COMMENT '缩略图',
  `sort` int NOT NULL DEFAULT '50' COMMENT '排序',
  `addtime` int NOT NULL DEFAULT '0' COMMENT '添加时间',
  `open` tinyint NOT NULL DEFAULT '0' COMMENT '0禁用1启用',
  PRIMARY KEY (`id`) USING BTREE,
  KEY `idx_link_status_sort` (`status`,`sort_order`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci ROW_FORMAT=DYNAMIC;

-- ── market_scope ──
CREATE TABLE `market_scope` (
  `code` varchar(16) NOT NULL COMMENT '市场码（与 supplier_certifications.scope 同值域）',
  `label_zh` varchar(64) NOT NULL COMMENT '中文展示名',
  `label_en` varchar(64) DEFAULT NULL COMMENT '英文名（报告/导出用；页面统一中文）',
  `sort_order` int NOT NULL DEFAULT '100' COMMENT '升序展示',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`code`),
  KEY `idx_market_scope_active_sort` (`is_active`,`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='目标市场字典';

-- ── match_candidate ──
CREATE TABLE `match_candidate` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `batch_id` bigint unsigned NOT NULL,
  `supplier_id` bigint NOT NULL,
  `notice_pk` int NOT NULL,
  `notice_item_id` bigint unsigned DEFAULT NULL,
  `code_score` decimal(6,2) DEFAULT NULL,
  `match_level` tinyint DEFAULT NULL,
  `basis_code` varchar(32) DEFAULT NULL,
  `matched_codes` json DEFAULT NULL,
  `industry_relation` varchar(20) DEFAULT NULL,
  `ai_verdict` varchar(16) DEFAULT NULL,
  `ai_confidence` decimal(3,2) DEFAULT NULL,
  `ai_reason` varchar(500) DEFAULT NULL,
  `ai_model` varchar(64) DEFAULT NULL,
  `ai_prompt_version` varchar(32) DEFAULT NULL,
  `ai_checked_at` datetime DEFAULT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'candidate',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `sales_feedback` varchar(20) DEFAULT NULL,
  `feedback_at` datetime DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `reviewed_by` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_batch_supplier_notice` (`batch_id`,`supplier_id`,`notice_pk`),
  KEY `idx_status` (`status`),
  KEY `idx_supplier` (`supplier_id`),
  KEY `idx_notice` (`notice_pk`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── message_tracking ──
CREATE TABLE `message_tracking` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `tenant_id` bigint NOT NULL DEFAULT '0',
  `channel` varchar(20) NOT NULL,
  `message_id` varchar(80) NOT NULL,
  `provider_message_id` varchar(500) DEFAULT NULL,
  `mass_log_id` bigint unsigned DEFAULT NULL,
  `notification_dispatch_id` bigint unsigned DEFAULT NULL,
  `account_id` bigint unsigned DEFAULT NULL,
  `lead_id` bigint unsigned DEFAULT NULL,
  `conversation_id` varchar(200) DEFAULT NULL,
  `recipient` varchar(500) NOT NULL DEFAULT '',
  `recipient_name` varchar(200) DEFAULT NULL,
  `subject` varchar(500) DEFAULT NULL,
  `message_content` mediumtext,
  `tracking_token` char(64) DEFAULT NULL,
  `callback_url` varchar(1000) DEFAULT NULL,
  `callback_secret` varchar(255) DEFAULT NULL,
  `idempotency_key` varchar(160) DEFAULT NULL,
  `metadata` longtext,
  `status` enum('queued','sending','sent','delivered','opened','read','played','replied','failed','bounced') NOT NULL DEFAULT 'queued',
  `error_message` varchar(1000) DEFAULT NULL,
  `sent_at` datetime DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `opened_at` datetime DEFAULT NULL COMMENT '打开/回复的权威来源',
  `last_open_at` datetime DEFAULT NULL,
  `read_at` datetime DEFAULT NULL,
  `played_at` datetime DEFAULT NULL,
  `replied_at` datetime DEFAULT NULL,
  `open_count` int unsigned NOT NULL DEFAULT '0',
  `reply_count` int unsigned NOT NULL DEFAULT '0',
  `reply_message_id` varchar(500) DEFAULT NULL,
  `reply_subject` varchar(500) DEFAULT NULL,
  `reply_preview` text,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_message_id` (`message_id`),
  UNIQUE KEY `uq_tracking_token` (`tracking_token`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='邮件发送/打开/回复跟踪';

-- ── message_tracking_callbacks ──
CREATE TABLE `message_tracking_callbacks` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `event_key` char(64) NOT NULL,
  `message_id` varchar(80) NOT NULL,
  `event` varchar(80) NOT NULL,
  `payload` longtext NOT NULL,
  `attempts` tinyint unsigned NOT NULL DEFAULT '0',
  `next_attempt_at` datetime NOT NULL,
  `last_error` varchar(1000) DEFAULT NULL,
  `delivered_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL,
  `updated_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_message_tracking_callback_event` (`event_key`),
  KEY `idx_message_tracking_callback_retry` (`delivered_at`,`next_attempt_at`,`attempts`),
  KEY `idx_message_tracking_callback_message` (`message_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── method_decisions ──
CREATE TABLE `method_decisions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `project_id` int unsigned NOT NULL COMMENT '采购需求 procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '绑定的需求版本（授权书同口径：版本变更须重新确认）',
  `inputs` json NOT NULL COMMENT '判定输入快照：七维答案+object_types+预算+品类+purpose',
  `recommended_method` varchar(16) NOT NULL COMMENT '引擎推荐 rfq/itb/rfp/eoi/lta',
  `reason_keys` json DEFAULT NULL COMMENT '命中路径（i18n 键数组，如 method_reason_recurring）',
  `missing_keys` json DEFAULT NULL COMMENT '应补充的采购信息（i18n 键数组，全案F08三输出之一）',
  `buyer_method` varchar(16) NOT NULL COMMENT '采购方最终确认方式（可偏离推荐）',
  `buyer_note` varchar(255) DEFAULT NULL COMMENT '偏离推荐的理由（偏离时必填）',
  `decided_by` bigint unsigned DEFAULT NULL COMMENT '确认人 users.id',
  `decided_at` int unsigned DEFAULT NULL COMMENT '确认时间（秒）',
  `review_result` varchar(16) DEFAULT NULL COMMENT '云境复核（feasibility 阶段）：maintained/corrected',
  `review_method` varchar(16) DEFAULT NULL COMMENT '复核修正后的方式（corrected 时非空）',
  `reviewer` varchar(64) DEFAULT NULL COMMENT '复核人（回调侧运营身份）',
  `engine_version` varchar(32) NOT NULL DEFAULT 'rules-v2' COMMENT '规则引擎版本证据（与F04同口径）',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `updated_at` int unsigned NOT NULL COMMENT '更新时间（秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_method_decision_ver` (`project_id`,`version_no`),
  KEY `idx_method_decision_project` (`project_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='F08 采购方式判定记录：规则引擎推荐+采购方确认+云境复核';

-- ── monthly_kpi ──
CREATE TABLE `monthly_kpi` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `employee_id` int unsigned NOT NULL COMMENT '关联员工',
  `kpi_month` varchar(7) NOT NULL COMMENT '考核月份，格式 YYYY-MM',
  `kpi_personal` int unsigned NOT NULL DEFAULT '0' COMMENT '外贸员注册KPI目标',
  `kpi_enterprise` int unsigned NOT NULL DEFAULT '0' COMMENT '企业注册KPI目标',
  `actual_personal` int unsigned NOT NULL DEFAULT '0' COMMENT '外贸员实际完成数',
  `actual_enterprise` int unsigned NOT NULL DEFAULT '0' COMMENT '企业实际完成数',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_employee_month` (`employee_id`,`kpi_month`),
  CONSTRAINT `fk_monthly_kpi_employee` FOREIGN KEY (`employee_id`) REFERENCES `employees` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='员工月度KPI完成情况';

-- ── notice ──
CREATE TABLE `notice` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '我们自己的身份标识（无业务含义、不复用、不回收）',
  `source_notice_id` varchar(100) NOT NULL COMMENT '源站公告编号；无编号时为 "~"+URL 规范化哈希（恒非空）',
  `buyer_reference` varchar(255) DEFAULT NULL COMMENT '采购方内部编号/参考号；可重复，仅人读对账，不做键',
  `source_url` varchar(1024) NOT NULL COMMENT '详情页完整 URL',
  `title_orig` varchar(500) NOT NULL COMMENT '源站标题，逐字保真（不翻译/不改写/不截断）',
  `content_orig` longtext COMMENT '源站正文，逐字保真；页面正文，不含附件',
  `title_zh` varchar(1000) DEFAULT NULL COMMENT '中文标题；缺失时展示层回退 title_orig',
  `content_zh` longtext COMMENT 'AI 抽取产生的分节中文说明（不是翻译）',
  `title_en` varchar(1000) DEFAULT NULL COMMENT '英文标题；英文源站可复用 title_orig',
  `content_en` longtext COMMENT 'AI 抽取产生的分节英文说明',
  `published_at` bigint DEFAULT NULL COMMENT '发布时间戳（UTC epoch 秒）',
  `published_precision` tinyint NOT NULL DEFAULT '0' COMMENT '发布精度：0=未知 1=仅日期 2=到时刻（防止把“当日”显示成 00:00）',
  `timezone` varchar(64) DEFAULT NULL COMMENT '默认时区（IANA，如 Africa/Johannesburg）',
  `timezone_source` tinyint NOT NULL DEFAULT '0' COMMENT '时区来源：0=未知 1=官方标明 2=推断 3=按UTC',
  `deadline_at` bigint DEFAULT NULL COMMENT '投标截止时间戳（UTC epoch 秒）',
  `deadline_precision` tinyint NOT NULL DEFAULT '0' COMMENT '截止精度：0=未知 1=仅日期 2=到时刻',
  `deadline_state` tinyint NOT NULL DEFAULT '0' COMMENT '截止可信度：0=未知 1=可信 2=占位日期 3=疑似笔误（与 precision 正交；v0.3 补）',
  `deadline_type` tinyint NOT NULL DEFAULT '0' COMMENT '截止类型：0=未知 1=投标 2=开标 3=澄清 4=踏勘 5=报名截止 6=框架到期',
  `deadline_timezone` varchar(64) DEFAULT NULL COMMENT '截止时区（仅与默认时区不同时填）',
  `withdrawn_at` bigint DEFAULT NULL COMMENT '撤回时间戳；NULL=未撤回',
  `first_fetched_at` bigint NOT NULL DEFAULT '0' COMMENT '首次入库时间戳（日增口径/上架时间）',
  `last_fetched_at` bigint NOT NULL DEFAULT '0' COMMENT '最后抓取时间戳（新鲜度告警依据）',
  `source_updated_at` bigint DEFAULT NULL COMMENT '源站声明的最后修改时间（决定是否重抓重抽）',
  `notice_kind` tinyint NOT NULL DEFAULT '0' COMMENT '公告阶段：0=未知 1=招标预告 2=招标公告 3=资格预审 4=变更公告 5=结果公告 6=合同公告 7=取消公告',
  `lifecycle` tinyint NOT NULL DEFAULT '0' COMMENT '生命周期：0=未知 1=active 2=withdrawn 3=awarded（不存“已过期”，由 deadline_at 现算）',
  `status_at` bigint DEFAULT NULL COMMENT '状态变更时刻（撤回/定标）',
  `platform_id` smallint unsigned NOT NULL COMMENT '来源平台字典外键（platform.id）；不存平台名字符串',
  `country_code` char(2) DEFAULT NULL COMMENT '主国家 ISO 3166-1 alpha-2',
  `country_source` tinyint NOT NULL DEFAULT '0' COMMENT '国家来源：0=未知 1=源站标明 2=推断 3=未知',
  `country_codes` json DEFAULT NULL COMMENT '多国公告的 ISO2 数组（占比约 0.1%，不值得建子表）',
  `buyer_id` bigint unsigned DEFAULT NULL COMMENT '采购方实体 id（buyer.id）；归不上就空，不硬猜',
  `buyer_name_raw` varchar(500) DEFAULT NULL COMMENT '采购方原文名（归一出错时可退回的证据，不可删）',
  `buyer_name_zh` varchar(500) DEFAULT NULL COMMENT '采购方中文名；缺失回退原文名',
  `industry_code` varchar(32) DEFAULT NULL COMMENT '行业大类（L1）码；细分进 notice_item_code',
  `industry_locked` tinyint NOT NULL DEFAULT '0' COMMENT '行业人工锁定：0=自动 1=人工锁定（重爬不得覆盖）',
  `language` char(5) DEFAULT NULL COMMENT '原文语言（ISO 639-1，如 en/ko/pt）',
  `registration_level` tinyint NOT NULL DEFAULT '0' COMMENT '注册层级：0=未知 1=basic 2=level1 3=level2 4=level3 5=medium 6=high 7=standard（v0.3 补）',
  `beneficiary_countries` varchar(500) DEFAULT NULL COMMENT '受援/受益国原文列表（v0.3 补）',
  `procurement_type` tinyint NOT NULL DEFAULT '0' COMMENT '采购方式：0=未知 1=公开招标 2=邀请招标 3=询价 4=建议书征询 5=信息征询 6=意向征询 7=资格预审/资格系统 8=竞争性谈判 9=单一来源/直接委托 10=框架协议 11=电子竞价 12=设计竞赛 13=其他',
  `procurement_category` tinyint NOT NULL DEFAULT '0' COMMENT '标的类别：0=未知 1=货物 2=工程 3=服务 4=其他',
  `procurement_type_raw` varchar(120) DEFAULT NULL COMMENT '源站采购类型原文（如 Invitation to Bid），归一失败时的证据',
  `incoterm` varchar(255) DEFAULT NULL COMMENT '贸易术语原文；不默认 FOB/CIF',
  `payment_terms` varchar(255) DEFAULT NULL COMMENT '付款方式原文/中文说明',
  `delivery_days_required` int DEFAULT NULL COMMENT '合同生效→交付天数',
  `contract_duration_days` int DEFAULT NULL COMMENT '合同工期/框架有效期天数',
  `amount_value` decimal(20,2) DEFAULT NULL COMMENT '代表金额数值；0 视为无效',
  `amount_currency` char(3) DEFAULT NULL COMMENT 'ISO 4217',
  `amount_type` tinyint NOT NULL DEFAULT '0' COMMENT '金额类型：0=未知 1=预算/估算 2=合同/中标 3=上限 4=其他',
  `amount_state` tinyint NOT NULL DEFAULT '0' COMMENT '金额状态：0=未知 1=有值 2=未披露 3=未找到 4=保密 5=解析失败',
  `amount_source` tinyint NOT NULL DEFAULT '0' COMMENT '金额来源：0=未知 1=原文单值 2=原文总额 3=分标段合计',
  `amount_raw` varchar(500) DEFAULT NULL COMMENT '原文金额表述（“公告未披露预算”本身也是信息）',
  `contacts` json DEFAULT NULL COMMENT '联系人数组 [{role,email,phone,name,title,org,address,raw_text,source}]',
  `entry_source` tinyint NOT NULL DEFAULT '1' COMMENT '来源：1=crawl 2=platform 3=api',
  `visibility` tinyint NOT NULL DEFAULT '1' COMMENT '可见性：1=public 2=targeted',
  `rfq_status` tinyint DEFAULT NULL COMMENT '平台 RFQ 状态：1=draft 2=published 3=closed；非平台行为 NULL',
  `publisher_account_id` bigint unsigned DEFAULT NULL COMMENT '平台自发布者账号 id',
  `opportunity_id` bigint unsigned DEFAULT NULL COMMENT '公告→商机关系（一公告一商机；替代旧 converted_opp_id）',
  `active_extract_id` bigint unsigned DEFAULT NULL COMMENT '当前生效的抽取批次（notice_extract.id）；门户读摘要/标的/资格都靠它定位版本',
  `is_opportunity` tinyint NOT NULL DEFAULT '0' COMMENT '是否商机：旧商机结果或结构化抽取确认后置 1',
  `merged_into_notice_id` bigint unsigned DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_platform_source` (`platform_id`,`source_notice_id`),
  KEY `idx_lifecycle_deadline` (`lifecycle`,`deadline_at`),
  KEY `idx_country_deadline` (`country_code`,`deadline_at`),
  KEY `idx_platform_published` (`platform_id`,`published_at`),
  KEY `idx_kind_published` (`notice_kind`,`published_at`),
  KEY `idx_buyer_deadline` (`buyer_id`,`deadline_at`),
  KEY `idx_deadline` (`deadline_at`),
  KEY `idx_industry` (`industry_code`),
  KEY `idx_buyer_reference` (`buyer_reference`(64)),
  KEY `idx_procurement` (`procurement_type`,`procurement_category`),
  KEY `idx_published` (`published_at`),
  KEY `idx_opportunity` (`opportunity_id`),
  KEY `idx_notice_opportunity` (`is_opportunity`,`deadline_at`),
  KEY `idx_first_fetched` (`first_fetched_at`),
  KEY `idx_source_notice` (`source_notice_id`),
  KEY `idx_lifecycle_country_deadline` (`lifecycle`,`country_code`,`deadline_at`),
  KEY `idx_notice_entry_source` (`entry_source`,`id`),
  KEY `idx_notice_taxonomy_open` (`id`,`deadline_at`,`entry_source`,`rfq_status`),
  KEY `ix_merged_into` (`merged_into_notice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告主表：只存“现在是什么”；历史与多值进子表';

-- ── notice__old_retired ──
CREATE TABLE `notice__old_retired` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '我们自己的身份标识（无业务含义、不复用、不回收）',
  `source_notice_id` varchar(100) NOT NULL COMMENT '源站公告编号；无编号时为 "~"+URL 规范化哈希（恒非空）',
  `buyer_reference` varchar(255) DEFAULT NULL COMMENT '采购方内部编号/参考号；可重复，仅人读对账，不做键',
  `source_url` varchar(1024) NOT NULL COMMENT '详情页完整 URL',
  `title_orig` varchar(500) NOT NULL COMMENT '源站标题，逐字保真（不翻译/不改写/不截断）',
  `content_orig` longtext COMMENT '源站正文，逐字保真；页面正文，不含附件',
  `title_zh` varchar(1000) DEFAULT NULL COMMENT '中文标题；缺失时展示层回退 title_orig',
  `content_zh` longtext COMMENT 'AI 抽取产生的分节中文说明（不是翻译）',
  `title_en` varchar(1000) DEFAULT NULL COMMENT '英文标题；英文源站可复用 title_orig',
  `content_en` longtext COMMENT 'AI 抽取产生的分节英文说明',
  `published_at` bigint DEFAULT NULL COMMENT '发布时间戳（UTC epoch 秒）',
  `published_precision` tinyint NOT NULL DEFAULT '0' COMMENT '发布精度：0=未知 1=仅日期 2=到时刻（防止把“当日”显示成 00:00）',
  `timezone` varchar(64) DEFAULT NULL COMMENT '默认时区（IANA，如 Africa/Johannesburg）',
  `timezone_source` tinyint NOT NULL DEFAULT '0' COMMENT '时区来源：0=未知 1=官方标明 2=推断 3=按UTC',
  `deadline_at` bigint DEFAULT NULL COMMENT '投标截止时间戳（UTC epoch 秒）',
  `deadline_precision` tinyint NOT NULL DEFAULT '0' COMMENT '截止精度：0=未知 1=仅日期 2=到时刻',
  `deadline_state` tinyint NOT NULL DEFAULT '0' COMMENT '截止可信度：0=未知 1=可信 2=占位日期 3=疑似笔误（与 precision 正交；v0.3 补）',
  `deadline_type` tinyint NOT NULL DEFAULT '0' COMMENT '截止类型：0=未知 1=投标 2=开标 3=澄清 4=踏勘 5=报名截止 6=框架到期',
  `deadline_timezone` varchar(64) DEFAULT NULL COMMENT '截止时区（仅与默认时区不同时填）',
  `withdrawn_at` bigint DEFAULT NULL COMMENT '撤回时间戳；NULL=未撤回',
  `first_fetched_at` bigint NOT NULL DEFAULT '0' COMMENT '首次入库时间戳（日增口径/上架时间）',
  `last_fetched_at` bigint NOT NULL DEFAULT '0' COMMENT '最后抓取时间戳（新鲜度告警依据）',
  `source_updated_at` bigint DEFAULT NULL COMMENT '源站声明的最后修改时间（决定是否重抓重抽）',
  `notice_kind` tinyint NOT NULL DEFAULT '0' COMMENT '公告阶段：0=未知 1=招标预告 2=招标公告 3=资格预审 4=变更公告 5=结果公告 6=合同公告 7=取消公告',
  `lifecycle` tinyint NOT NULL DEFAULT '0' COMMENT '生命周期：0=未知 1=active 2=withdrawn 3=awarded（不存“已过期”，由 deadline_at 现算）',
  `status_at` bigint DEFAULT NULL COMMENT '状态变更时刻（撤回/定标）',
  `platform_id` smallint unsigned NOT NULL COMMENT '来源平台字典外键（platform.id）；不存平台名字符串',
  `country_code` char(2) DEFAULT NULL COMMENT '主国家 ISO 3166-1 alpha-2',
  `country_source` tinyint NOT NULL DEFAULT '0' COMMENT '国家来源：0=未知 1=源站标明 2=推断 3=未知',
  `country_codes` json DEFAULT NULL COMMENT '多国公告的 ISO2 数组（占比约 0.1%，不值得建子表）',
  `buyer_id` bigint unsigned DEFAULT NULL COMMENT '采购方实体 id（buyer.id）；归不上就空，不硬猜',
  `buyer_name_raw` varchar(500) DEFAULT NULL COMMENT '采购方原文名（归一出错时可退回的证据，不可删）',
  `buyer_name_zh` varchar(500) DEFAULT NULL COMMENT '采购方中文名；缺失回退原文名',
  `industry_code` varchar(32) DEFAULT NULL COMMENT '行业大类（L1）码；细分进 notice_item_code',
  `industry_locked` tinyint NOT NULL DEFAULT '0' COMMENT '行业人工锁定：0=自动 1=人工锁定（重爬不得覆盖）',
  `language` char(5) DEFAULT NULL COMMENT '原文语言（ISO 639-1，如 en/ko/pt）',
  `registration_level` tinyint NOT NULL DEFAULT '0' COMMENT '注册层级：0=未知 1=basic 2=level1 3=level2 4=level3 5=medium 6=high 7=standard（v0.3 补）',
  `beneficiary_countries` varchar(500) DEFAULT NULL COMMENT '受援/受益国原文列表（v0.3 补）',
  `procurement_type` tinyint NOT NULL DEFAULT '0' COMMENT '采购方式：0=未知 1=公开招标 2=邀请招标 3=询价 4=建议书征询 5=信息征询 6=意向征询 7=资格预审/资格系统 8=竞争性谈判 9=单一来源/直接委托 10=框架协议 11=电子竞价 12=设计竞赛 13=其他',
  `procurement_category` tinyint NOT NULL DEFAULT '0' COMMENT '标的类别：0=未知 1=货物 2=工程 3=服务 4=其他',
  `procurement_type_raw` varchar(120) DEFAULT NULL COMMENT '源站采购类型原文（如 Invitation to Bid），归一失败时的证据',
  `incoterm` varchar(255) DEFAULT NULL COMMENT '贸易术语原文；不默认 FOB/CIF',
  `payment_terms` varchar(255) DEFAULT NULL COMMENT '付款方式原文/中文说明',
  `delivery_days_required` int DEFAULT NULL COMMENT '合同生效→交付天数',
  `contract_duration_days` int DEFAULT NULL COMMENT '合同工期/框架有效期天数',
  `amount_value` decimal(20,2) DEFAULT NULL COMMENT '代表金额数值；0 视为无效',
  `amount_currency` char(3) DEFAULT NULL COMMENT 'ISO 4217',
  `amount_type` tinyint NOT NULL DEFAULT '0' COMMENT '金额类型：0=未知 1=预算/估算 2=合同/中标 3=上限 4=其他',
  `amount_state` tinyint NOT NULL DEFAULT '0' COMMENT '金额状态：0=未知 1=有值 2=未披露 3=未找到 4=保密 5=解析失败',
  `amount_source` tinyint NOT NULL DEFAULT '0' COMMENT '金额来源：0=未知 1=原文单值 2=原文总额 3=分标段合计',
  `amount_raw` varchar(500) DEFAULT NULL COMMENT '原文金额表述（“公告未披露预算”本身也是信息）',
  `contacts` json DEFAULT NULL COMMENT '联系人数组 [{role,email,phone,name,title,org,address,raw_text,source}]',
  `entry_source` tinyint NOT NULL DEFAULT '1' COMMENT '来源：1=crawl 2=platform 3=api',
  `visibility` tinyint NOT NULL DEFAULT '1' COMMENT '可见性：1=public 2=targeted',
  `rfq_status` tinyint DEFAULT NULL COMMENT '平台 RFQ 状态：1=draft 2=published 3=closed；非平台行为 NULL',
  `publisher_account_id` bigint unsigned DEFAULT NULL COMMENT '平台自发布者账号 id',
  `opportunity_id` bigint unsigned DEFAULT NULL COMMENT '公告→商机关系（一公告一商机；替代旧 converted_opp_id）',
  `active_extract_id` bigint unsigned DEFAULT NULL COMMENT '当前生效的抽取批次（notice_extract.id）；门户读摘要/标的/资格都靠它定位版本',
  `is_opportunity` tinyint NOT NULL DEFAULT '0' COMMENT '是否商机：旧商机结果或结构化抽取确认后置 1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_platform_source` (`platform_id`,`source_notice_id`),
  KEY `idx_lifecycle_deadline` (`lifecycle`,`deadline_at`),
  KEY `idx_country_deadline` (`country_code`,`deadline_at`),
  KEY `idx_platform_published` (`platform_id`,`published_at`),
  KEY `idx_kind_published` (`notice_kind`,`published_at`),
  KEY `idx_buyer_deadline` (`buyer_id`,`deadline_at`),
  KEY `idx_deadline` (`deadline_at`),
  KEY `idx_industry` (`industry_code`),
  KEY `idx_buyer_reference` (`buyer_reference`(64)),
  KEY `idx_procurement` (`procurement_type`,`procurement_category`),
  KEY `idx_published` (`published_at`),
  KEY `idx_opportunity` (`opportunity_id`),
  KEY `idx_notice_opportunity` (`is_opportunity`,`deadline_at`),
  KEY `idx_first_fetched` (`first_fetched_at`),
  KEY `idx_source_notice` (`source_notice_id`),
  KEY `idx_lifecycle_country_deadline` (`lifecycle`,`country_code`,`deadline_at`),
  KEY `idx_notice_entry_source` (`entry_source`,`id`),
  KEY `idx_notice_taxonomy_open` (`id`,`deadline_at`,`entry_source`,`rfq_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告主表：只存“现在是什么”；历史与多值进子表';

-- ── notice_access_grants ──
CREATE TABLE `notice_access_grants` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `opportunity_id` bigint unsigned DEFAULT NULL,
  `notice_id` bigint unsigned DEFAULT NULL,
  `grant_type` enum('free','single','subscription') NOT NULL DEFAULT 'free',
  `price` decimal(10,2) NOT NULL DEFAULT '0.00',
  `granted_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_opportunity` (`user_id`,`opportunity_id`),
  UNIQUE KEY `uk_user_notice` (`user_id`,`notice_id`),
  KEY `idx_opportunity_id` (`opportunity_id`),
  KEY `idx_notice_id` (`notice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告解锁流水';

-- ── notice_ai_summaries ──
CREATE TABLE `notice_ai_summaries` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `notice_id` bigint unsigned NOT NULL,
  `core_deliverables` text,
  `key_qualifications` text,
  `payment_cycle` text,
  `risk_alerts` text,
  `model` varchar(100) NOT NULL,
  `provider_base_url` varchar(500) NOT NULL,
  `input_tokens` int unsigned DEFAULT NULL,
  `output_tokens` int unsigned DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `competitive_landscape` text COMMENT '竞争格局分析',
  `bid_strategy` text COMMENT '投标策略建议',
  `score_qualification` tinyint unsigned DEFAULT NULL COMMENT '资质匹配度(0-100)',
  `score_experience` tinyint unsigned DEFAULT NULL COMMENT '经验匹配度(0-100)',
  `score_certification` tinyint unsigned DEFAULT NULL COMMENT '认证覆盖度(0-100)',
  `score_region` tinyint unsigned DEFAULT NULL COMMENT '地域适配度(0-100)',
  `score_scale` tinyint unsigned DEFAULT NULL COMMENT '规模匹配度(0-100)',
  `score_delivery` tinyint unsigned DEFAULT NULL COMMENT '交期适配度(0-100)',
  `score_price` tinyint unsigned DEFAULT NULL COMMENT '价格竞争力(0-100)',
  `score_overall` tinyint unsigned DEFAULT NULL COMMENT '综合适配分(0-100)',
  `score_reasons` text COMMENT '各维度评分理由JSON',
  `score_reasoning` text COMMENT 'AI评分思维链推理过程文本',
  `match_results` text COMMENT 'AI 智能匹配 Top N 结果JSON（与评分 score_reasons 分键）',
  `profile_hash` char(64) DEFAULT NULL COMMENT '生成时企业画像+诊断字段的 sha256 指纹；画像变更后旧摘要失效',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_notice` (`user_id`,`notice_id`),
  KEY `idx_notice` (`notice_id`),
  KEY `idx_user_created` (`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='AI投标结果分析';

-- ── notice_amount_cache ──
CREATE TABLE `notice_amount_cache` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `notice_id` bigint unsigned NOT NULL,
  `amount` decimal(20,2) DEFAULT NULL,
  `currency` varchar(10) DEFAULT NULL,
  `amount_usd` decimal(20,2) DEFAULT NULL,
  `inferred` tinyint(1) NOT NULL DEFAULT '0',
  `parse_version` smallint NOT NULL DEFAULT '1',
  `parsed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice` (`notice_id`),
  KEY `idx_version` (`parse_version`),
  KEY `idx_amount_cache_notice_amount` (`notice_id`,`amount_usd`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告金额解析缓存表';

-- ── notice_attachment_text ──
CREATE TABLE `notice_attachment_text` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `notice_pk` int NOT NULL,
  `source_url` varchar(1024) NOT NULL,
  `file_name` varchar(255) DEFAULT NULL,
  `http_status` int DEFAULT NULL,
  `content_type` varchar(100) DEFAULT NULL,
  `bytes` int DEFAULT NULL,
  `text_chars` int NOT NULL DEFAULT '0',
  `text_text` longtext,
  `sha256` char(64) DEFAULT NULL,
  `parser` varchar(32) DEFAULT NULL,
  `status` varchar(20) NOT NULL,
  `error` varchar(255) DEFAULT NULL,
  `fetched_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notice_url` (`notice_pk`,`source_url`(255)),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告附件旁表';

-- ── notice_attribution_nodes ──
CREATE TABLE `notice_attribution_nodes` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `notice_pk` int unsigned NOT NULL COMMENT 'crm_bid_notices.id 内部主键；不用 notice_id 外部编号（实测撞号）',
  `node_code` varchar(40) NOT NULL COMMENT '最深落点 UGT-*；祖先不落库，由 attribution.pathOfLandingNodes 现算',
  `level` tinyint unsigned NOT NULL DEFAULT '0' COMMENT '由 node_code 码长唯一决定，仅冗余展示用，不作任何判据',
  `confidence` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT 'AI 置信；legacy_tag 固定 1.00',
  `source` varchar(20) NOT NULL COMMENT 'legacy_tag / ai / manual',
  `model` varchar(64) NOT NULL DEFAULT '' COMMENT '产出模型标识，审计用',
  `evidence_text` varchar(1000) DEFAULT NULL COMMENT '原文证据',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_node` (`notice_pk`,`node_code`),
  KEY `idx_source_notice` (`source`,`notice_pk`),
  KEY `idx_node` (`node_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告品目对照表';

-- ── notice_content_lock ──
CREATE TABLE `notice_content_lock` (
  `notice_pk` int NOT NULL,
  `old_description` longtext,
  `old_chars` int NOT NULL DEFAULT '0',
  `new_source` varchar(20) NOT NULL DEFAULT 'attachment',
  `enabled` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`notice_pk`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── notice_deadline ──
CREATE TABLE `notice_deadline` (
  `notice_pk` int NOT NULL,
  `deadline_state` varchar(20) NOT NULL COMMENT 'known/unknown/placeholder/typo_suspect/framework_end/invalid',
  `deadline_type` varchar(20) NOT NULL DEFAULT 'bid' COMMENT 'bid/framework_end/registration/award/info',
  `effective_ts` bigint DEFAULT NULL COMMENT '对外有效截止时间（UTC 秒）；不可信时为 NULL',
  `confidence` tinyint NOT NULL DEFAULT '0' COMMENT '0-100',
  `deadline_timezone` varchar(64) DEFAULT NULL COMMENT '截止时间时区令牌（语义层：仅 GMT±HH:MM / UTC / IANA Area/City，禁止自由文本；无令牌为 NULL）',
  `timezone_source` varchar(20) DEFAULT NULL COMMENT '时区来源：explicit=源含可计算令牌 / assumed_utc=源仅墙上时分按 UTC 存 / date=仅日期 / NULL=未知',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`notice_pk`),
  KEY `idx_state_type` (`deadline_state`,`deadline_type`),
  KEY `idx_effective` (`effective_ts`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告截止时间';

-- ── notice_deadline_lock ──
CREATE TABLE `notice_deadline_lock` (
  `notice_pk` int NOT NULL,
  `old_deadline` varchar(50) DEFAULT NULL,
  `old_deadline_ts` bigint DEFAULT NULL,
  `new_deadline` varchar(50) DEFAULT NULL,
  `new_deadline_ts` bigint DEFAULT NULL,
  `state` varchar(20) NOT NULL,
  `reason` varchar(255) NOT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`notice_pk`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── notice_deadline_quarantine ──
CREATE TABLE `notice_deadline_quarantine` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `notice_pk` int NOT NULL,
  `raw_deadline` varchar(50) DEFAULT NULL,
  `raw_deadline_ts` bigint DEFAULT NULL,
  `published_date` varchar(50) DEFAULT NULL,
  `state` varchar(20) NOT NULL,
  `reason` varchar(255) NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'pending' COMMENT 'pending/approved/rejected',
  `reviewer` varchar(64) DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notice_pk` (`notice_pk`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='截止时间可疑值隔离队列；API 默认不返回';

-- ── notice_doc ──
CREATE TABLE `notice_doc` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告',
  `seq` smallint unsigned NOT NULL COMMENT '第几个（重爬按它对齐）',
  `kind` tinyint NOT NULL DEFAULT '1' COMMENT '类型：1=附件 2=外链 3=正文快照（v0.3 补）',
  `name` varchar(500) DEFAULT NULL COMMENT '文件名（源站原名）',
  `source_url` varchar(1024) DEFAULT NULL COMMENT '源站路径（可能失效，不能当唯一依据）',
  `object_key` varchar(512) DEFAULT NULL COMMENT '原件对象存储 key（全链路唯一不可重建的东西）',
  `text_key` varchar(512) DEFAULT NULL COMMENT '解析/OCR 文本对象存储 key；空=尚未产出',
  `text_status` tinyint NOT NULL DEFAULT '1' COMMENT '文本处理状态：1=待处理 2=成功 3=失败 4=不支持',
  `text_source` tinyint DEFAULT NULL COMMENT '文本来源：1=原生解析 2=OCR 3=混合',
  `mime` varchar(100) DEFAULT NULL COMMENT 'MIME 或扩展名（决定解析器与是否 OCR）',
  `size_bytes` bigint DEFAULT NULL COMMENT '文件大小（几 KB 的 PDF 基本是错误页）',
  `content_hash` char(64) DEFAULT NULL COMMENT '原件 sha256（去重/完整性校验；v0.3 补）',
  `http_status` smallint DEFAULT NULL COMMENT '下载时 HTTP 状态（识别错误页；v0.3 补）',
  `fetched_at` bigint DEFAULT NULL COMMENT '下载时刻（UTC；v0.3 补）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_seq` (`notice_id`,`seq`),
  KEY `idx_text_status` (`text_status`),
  KEY `idx_notice` (`notice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='附件与原件：文本可重算，原件不可重建';

-- ── notice_external_code ──
CREATE TABLE `notice_external_code` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告',
  `code_system` varchar(16) NOT NULL COMMENT '外部体系：cpv / okpd2 / unspsc / catmat / g2b / tw_pcc',
  `external_code` varchar(32) NOT NULL COMMENT '源站原始码，逐字保真（不做归一）',
  `ugt_code` varchar(16) DEFAULT NULL COMMENT '映射到的 UGT 码；未映射为空',
  `confidence` decimal(3,2) DEFAULT NULL COMMENT '映射置信度（未映射为空）',
  `mapping_version` varchar(16) DEFAULT NULL COMMENT '命中的映射表版本',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_ext` (`notice_id`,`code_system`,`external_code`),
  KEY `idx_ext` (`code_system`,`external_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='源站外部分类码：与 notice_item_code（只存 UGT 码）分离';

-- ── notice_extract ──
CREATE TABLE `notice_extract` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '批次主键',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告（notice.id）',
  `prompt_version` varchar(40) NOT NULL COMMENT '提示词版本（如 opp-structured-v5）',
  `input_hash` char(64) NOT NULL COMMENT '输入内容 sha256：判重键是“内容有没有变”，不是“多久没抽”',
  `summary_zh` longtext COMMENT '五节摘要（候选）；确认时才写主表 content_zh',
  `summary_en` longtext COMMENT '英文摘要（候选）；确认时写主表 content_en',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '状态：1=待确认 2=已确认 3=已驳回 4=失败',
  `operator` varchar(64) DEFAULT NULL COMMENT '确认人账号标识',
  `model` varchar(64) DEFAULT NULL COMMENT '模型标识（如 deepseek-flash）',
  `error` varchar(500) DEFAULT NULL COMMENT '失败原因摘要',
  `created_at` bigint NOT NULL DEFAULT '0' COMMENT '抽取时刻（UTC epoch 秒）',
  `confirmed_at` bigint DEFAULT NULL COMMENT '确认时刻（UTC epoch 秒）；NULL=未确认',
  `incoterm` varchar(255) DEFAULT NULL COMMENT '本批次抽到的贸易术语',
  `payment_terms` varchar(255) DEFAULT NULL COMMENT '本批次抽到的付款方式',
  `delivery_days_required` int DEFAULT NULL COMMENT '本批次抽到的交付天数',
  `contract_duration_days` int DEFAULT NULL COMMENT '本批次抽到的合同工期',
  `budget_amount` decimal(20,2) DEFAULT NULL COMMENT '候选预算/合同金额（单值才填）',
  `budget_currency` char(3) DEFAULT NULL COMMENT '候选币种 ISO 4217',
  `budget_raw` varchar(500) DEFAULT NULL COMMENT '候选金额原文/中文说明',
  `contacts` json DEFAULT NULL COMMENT '候选联系人数组（结构同 notice.contacts）',
  `timeline` json DEFAULT NULL COMMENT '候选时间线原文（确认时再按需解析进 notice_time_point）',
  `source_chars` int NOT NULL DEFAULT '0' COMMENT '参与抽取的字符数（复现用）',
  `attachments_used` json DEFAULT NULL COMMENT '进了 prompt 的附件清单（复现用）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_prompt_hash` (`notice_id`,`prompt_version`,`input_hash`),
  KEY `idx_status` (`status`),
  KEY `idx_notice` (`notice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='抽取批次：候选版本，门户只认主表 active_extract_id';

-- ── notice_favorites ──
CREATE TABLE `notice_favorites` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `notice_id` bigint unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_notice` (`user_id`,`notice_id`),
  KEY `idx_user_created` (`user_id`,`created_at`),
  KEY `idx_notice` (`notice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='收藏公告';

-- ── notice_fill_queue ──
CREATE TABLE `notice_fill_queue` (
  `notice_pk` bigint unsigned NOT NULL COMMENT '待补的旧公告主键（notice_public.notice_pk；经 notice_id_map 可换 notice.id）',
  `platform_id` smallint unsigned NOT NULL COMMENT '该公告归属平台（platform.id）',
  PRIMARY KEY (`notice_pk`),
  KEY `idx_platform` (`platform_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='待补队列：已入 notice 但缺 notice_source_channel 行的公告（当前为新上平台回填用）';

-- ── notice_interests ──
CREATE TABLE `notice_interests` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `notice_id` bigint unsigned NOT NULL,
  `interest_type` enum('interested','subscribed') NOT NULL DEFAULT 'interested',
  `source` varchar(40) NOT NULL DEFAULT 'detail_page',
  `note` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_notice_type` (`user_id`,`notice_id`,`interest_type`),
  KEY `idx_notice_type` (`notice_id`,`interest_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告意向表。（感兴趣/订阅）';

-- ── notice_item ──
CREATE TABLE `notice_item` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `extract_id` bigint unsigned NOT NULL COMMENT '所属抽取批次',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告（冗余，便于按公告直查）',
  `lot_no` varchar(50) DEFAULT NULL COMMENT '标段号；不属于任何标段存 NULL（不写空串）',
  `seq` smallint unsigned NOT NULL COMMENT '序号：保留模型输出顺序',
  `name_zh` varchar(255) NOT NULL COMMENT '品名（中文）；空的标的既无法展示也无法撮合',
  `name_en` varchar(255) DEFAULT NULL COMMENT '品名（英文）',
  `quantity` decimal(18,3) DEFAULT NULL COMMENT '数量；0 一律存 NULL（实测大量 0 是“没抽到”）',
  `unit` varchar(30) DEFAULT NULL COMMENT '单位',
  `specs` json DEFAULT NULL COMMENT '规格参数键值对（不同品类差异大）',
  `ugt_code` varchar(32) DEFAULT NULL COMMENT '该标的主品目码（撮合用）；必须是公告级 notice_item_code 的子集',
  `confidence` decimal(3,2) DEFAULT NULL COMMENT '置信度 0.00–1.00',
  `raw_text` text COMMENT '证据片段（数量/规格最容易被改写）',
  `source` tinyint NOT NULL DEFAULT '1' COMMENT '来源：1=模型 2=人工',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_extract_seq` (`extract_id`,`seq`),
  KEY `idx_notice` (`notice_id`),
  KEY `idx_ugt` (`ugt_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='采购标的：一行一个，挂抽取批次';

-- ── notice_item_code ──
CREATE TABLE `notice_item_code` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告',
  `code` varchar(32) NOT NULL COMMENT '品类树节点码',
  `level` tinyint NOT NULL COMMENT '层级 1..5（行业墙只认 L1，撮合看深层）',
  `source` tinyint NOT NULL DEFAULT '0' COMMENT '来源：0=未知 1=源站分类 2=规则映射 3=模型抽取 4=人工',
  `confidence` decimal(3,2) DEFAULT NULL COMMENT '置信度（模型抽取需阈值过滤）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_code` (`notice_id`,`code`),
  KEY `idx_code` (`code`),
  KEY `idx_nic_source_notice` (`source`,`notice_id`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告级品目码：一码一行；标的的主码是它的子集';

-- ── notice_items ──
CREATE TABLE `notice_items` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `notice_pk` int NOT NULL,
  `lot_no` varchar(20) DEFAULT NULL,
  `line_no` int DEFAULT NULL,
  `name_zh` varchar(255) NOT NULL,
  `name_en` varchar(255) DEFAULT NULL,
  `quantity` decimal(20,4) DEFAULT NULL,
  `unit` varchar(30) DEFAULT NULL,
  `ugt_code` varchar(32) DEFAULT NULL,
  `alternatives` json DEFAULT NULL,
  `confidence` decimal(3,2) DEFAULT NULL,
  `source` varchar(20) NOT NULL DEFAULT 'manual',
  `evidence` json DEFAULT NULL,
  `prompt_version` varchar(64) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `specs` json DEFAULT NULL COMMENT '规格键值：{"参数名":"参数值"}；由抽取链路写入',
  `specs_confidence` decimal(3,2) DEFAULT NULL COMMENT '规格抽取置信度 0~1；<0.6 前端标待核验',
  `spec_template_code` varchar(16) DEFAULT NULL COMMENT '使用的属性模板/族码，便于回溯抽取口径',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_lot_line` (`notice_pk`,`lot_no`,`line_no`),
  KEY `idx_notice` (`notice_pk`),
  KEY `idx_code` (`ugt_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── notice_lot ──
CREATE TABLE `notice_lot` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告',
  `lot_no` varchar(50) NOT NULL COMMENT '标段号（如 B7 / 标段一）',
  `lot_name` varchar(500) DEFAULT NULL COMMENT '标段名称（原文）',
  `amount_value` decimal(20,2) DEFAULT NULL COMMENT '该标段金额；0/负一律不收',
  `amount_currency` char(3) DEFAULT NULL COMMENT '该标段币种（允许与主表不同）',
  `amount_raw` varchar(500) DEFAULT NULL COMMENT '该标段原文表述（证据锚点）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_lot` (`notice_id`,`lot_no`),
  KEY `idx_notice` (`notice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='分标段金额：截止时间不在这张表（在 notice_time_point.lot_no）';

-- ── notice_requirement ──
CREATE TABLE `notice_requirement` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `extract_id` bigint unsigned NOT NULL COMMENT '所属抽取批次',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告（冗余）',
  `seq` smallint unsigned NOT NULL COMMENT '序号（抽取时已按重要度排序）',
  `type` tinyint NOT NULL DEFAULT '0' COMMENT '类型：0=未知 1=资质 2=经验 3=财务 4=人员 5=本地化 6=注册 7=技术 8=商务 9=交付 10=投标 11=保证金 12=质保 13=语言 14=其他',
  `importance` tinyint NOT NULL DEFAULT '0' COMMENT '重要度：0=未知 1=强制 2=评分 3=优先',
  `is_gate` tinyint NOT NULL DEFAULT '1' COMMENT '1=准入门槛 2=商务条款/公告事实（实测“商务”类占 28%，多为公告事实）',
  `title` varchar(255) NOT NULL COMMENT '一句话要求（中文，20 字内）',
  `raw_text` text NOT NULL COMMENT '原文证据（逐字摘录）',
  `confidence` decimal(3,2) DEFAULT NULL COMMENT '置信度',
  `source` tinyint NOT NULL DEFAULT '1' COMMENT '来源：1=模型 2=人工',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_extract_seq` (`extract_id`,`seq`),
  KEY `idx_notice` (`notice_id`),
  KEY `idx_type` (`type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='资格要求：一行一条，挂抽取批次';

-- ── notice_requirement_items ──
CREATE TABLE `notice_requirement_items` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `notice_pk` bigint unsigned NOT NULL COMMENT '公告业务主键，对应 notice_public.notice_pk',
  `version` int unsigned NOT NULL DEFAULT '1' COMMENT '抽取版本：重抽 +1，历史版本保留',
  `seq` int unsigned NOT NULL COMMENT '项序号：同版本内唯一，跨版本稳定复用',
  `requirement_type` varchar(32) NOT NULL COMMENT 'certification/experience/financial/personnel/localization/registration/technical/commercial/delivery/submission/bond/language/warranty/other',
  `importance` varchar(16) NOT NULL DEFAULT 'scored' COMMENT 'mandatory=废标项/scored=评分项/preferred=加分项',
  `title` varchar(255) NOT NULL COMMENT '业务可读标题',
  `value_json` json DEFAULT NULL COMMENT '结构化要求（无法结构化时为空，用 raw_text）',
  `raw_text` text NOT NULL COMMENT '公告原文片段（供人工复核）',
  `source_json` json NOT NULL COMMENT '证据锚点：kind/ref/locator/quote/capturedAt',
  `extraction_method` varchar(16) NOT NULL DEFAULT 'llm' COMMENT 'rule/llm/manual',
  `confidence` decimal(3,2) NOT NULL DEFAULT '0.00' COMMENT '抽取置信度 0~1',
  `prompt_version` varchar(64) DEFAULT NULL COMMENT '抽取 prompt 版本，便于复现',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_req_notice_version_seq` (`notice_pk`,`version`,`seq`),
  KEY `idx_req_notice_version` (`notice_pk`,`version`),
  KEY `idx_req_type` (`requirement_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='投标可行性报告：公告要求项（结构化+原文锚点）';

-- ── notice_revision ──
CREATE TABLE `notice_revision` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告',
  `seq` smallint unsigned NOT NULL COMMENT '第几次变更（详情页“变更记录（共 N 次）”）',
  `kind` tinyint NOT NULL COMMENT '类型：1=补遗 2=澄清 3=延期 4=撤回 5=更正',
  `raw_text` longtext COMMENT '本次变更原文（“为什么截止从 12-10 变成 12-21”的唯一依据）',
  `source_url` varchar(1024) DEFAULT NULL COMMENT '变更文件链接',
  `applied_at` bigint DEFAULT NULL COMMENT '应用到主表的时刻；NULL=未应用',
  `changes` json DEFAULT NULL COMMENT '字段级变更，如 {"deadline_at":1797843600}',
  `content_hash` char(64) NOT NULL COMMENT '变更内容 sha256（重抓去重）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_hash` (`notice_id`,`content_hash`),
  KEY `idx_notice_seq` (`notice_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='变更留痕：补遗与撤回可审计、可回滚';

-- ── notice_source_channel ──
CREATE TABLE `notice_source_channel` (
  `notice_id` varchar(100) NOT NULL COMMENT '源站公告编号（= notice.source_notice_id，不是 notice.id）；本表单列主键，跨平台同编号会冲突',
  `source_channel` varchar(50) NOT NULL COMMENT '采集通道码原文（源库 bid_notices.source_channel）；经 notice_channel_platform 映射到 platform.id',
  PRIMARY KEY (`notice_id`),
  KEY `idx_channel` (`source_channel`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告 → 采集通道：按源站编号回查采集通道；平台归一的唯一来源，替代 bid_notices 加列';

-- ── notice_source_snapshots ──
CREATE TABLE `notice_source_snapshots` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `notice_pk` int NOT NULL,
  `source_url` varchar(1024) NOT NULL,
  `http_status` int DEFAULT NULL,
  `fetched_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `content_type` varchar(120) DEFAULT NULL,
  `content_hash` char(64) DEFAULT NULL,
  `raw_text` longtext,
  `error` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_notice` (`notice_pk`),
  KEY `idx_hash` (`content_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── notice_time_point ──
CREATE TABLE `notice_time_point` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告',
  `kind` tinyint NOT NULL COMMENT '类型：1=提问截止 2=踏勘/标前会 3=获取文件截止 4=开标 5=授标 6=合同开始 7=合同结束 8=交付期限 9=报价有效期 10=其他',
  `seq` smallint unsigned NOT NULL COMMENT '同类型序号（唯一键用它，lot_no 可空不能做键）',
  `lot_no` varchar(50) DEFAULT NULL COMMENT '所属标段；空=整条公告级',
  `at` bigint NOT NULL COMMENT '时刻（UTC epoch 秒）',
  `timezone` varchar(64) DEFAULT NULL COMMENT '该时间点的时区（IANA）',
  `precision` tinyint NOT NULL DEFAULT '0' COMMENT '精度：0=未知 1=仅日期 2=到时刻',
  `source` tinyint NOT NULL DEFAULT '0' COMMENT '来源：0=未知 1=官方标明 2=我们推断',
  `label` varchar(255) DEFAULT NULL COMMENT '源站原文表述（pre-bid meeting / site inspection …）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_kind_seq` (`notice_id`,`kind`,`seq`),
  KEY `idx_kind_at` (`kind`,`at`),
  KEY `idx_notice_lot` (`notice_id`,`lot_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='零散时间点：一行一个，时区/精度各自独立';

-- ── notice_title ──
CREATE TABLE `notice_title` (
  `notice_pk` int NOT NULL,
  `title_raw` varchar(500) DEFAULT NULL,
  `title_clean` varchar(500) DEFAULT NULL,
  `title_suggested` varchar(500) DEFAULT NULL,
  `title_quality` varchar(20) NOT NULL,
  `title_source` varchar(20) NOT NULL,
  `changed` tinyint(1) NOT NULL DEFAULT '0',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`notice_pk`),
  KEY `idx_quality` (`title_quality`),
  KEY `idx_changed` (`changed`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── notice_title_lock ──
CREATE TABLE `notice_title_lock` (
  `notice_pk` int NOT NULL,
  `old_title` varchar(500) DEFAULT NULL,
  `new_title` varchar(500) DEFAULT NULL,
  `reason` varchar(64) NOT NULL DEFAULT 'title-normalize',
  `enabled` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`notice_pk`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── notice_winner ──
CREATE TABLE `notice_winner` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `notice_id` bigint unsigned NOT NULL COMMENT '归属公告',
  `position` int unsigned NOT NULL DEFAULT '1' COMMENT '第几家中标方，从 1 起',
  `winner_name` varchar(255) NOT NULL COMMENT '中标方名称（原文）',
  `entity_id` varchar(64) DEFAULT NULL COMMENT '注册号/税号（源站给了才填）',
  `entity_scheme` varchar(32) DEFAULT NULL COMMENT '注册号体系（OCDS scheme / PL-NIP 等）',
  `country_code` char(2) DEFAULT NULL COMMENT '中标方国别 ISO 3166',
  `amount_value` decimal(20,2) DEFAULT NULL COMMENT '该家中标额（合同额）；缺失留空不猜',
  `amount_currency` char(3) DEFAULT NULL COMMENT '该家中标额币种 ISO 4217',
  `source_field` varchar(64) DEFAULT NULL COMMENT '证据来源字段（awards[].suppliers / contractors 等）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_winner` (`notice_id`,`position`),
  KEY `idx_notice_winner_name` (`winner_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='授标结果的中标方：notice 是唯一真相，本表是 kind=5/6 公告的 1:N 投影';

-- ── notifications ──
CREATE TABLE `notifications` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int unsigned NOT NULL COMMENT '收件人 user_id',
  `type` varchar(48) NOT NULL COMMENT '类型：procurement.* / buyer.* / 系统广播',
  `title` varchar(200) NOT NULL COMMENT '标题',
  `body` varchar(500) DEFAULT NULL COMMENT '正文摘要',
  `link` varchar(200) DEFAULT NULL COMMENT '跳转链接，如 /rfq/{id}',
  `ref_id` bigint unsigned DEFAULT NULL COMMENT '关联业务对象 id，幂等/去重用',
  `is_read` tinyint(1) NOT NULL DEFAULT '0' COMMENT '0未读 1已读',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `payload` json DEFAULT NULL COMMENT '通知参数（前端按 type 渲染 i18n 文案）',
  `dedupe_key` varchar(96) DEFAULT NULL COMMENT '事件幂等键（如 procurement.published:123:v2）；NULL=不参与去重',
  `deleted_at` datetime DEFAULT NULL COMMENT '软删时间；非空=用户已删除（读路径统一过滤）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notif_dedupe` (`dedupe_key`),
  KEY `idx_notif_user` (`user_id`,`is_read`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='站内信收件箱：RFQ闭环等站内提醒；ref_id 供幂等去重';

-- ── official_keyword_groups ──
CREATE TABLE `official_keyword_groups` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(100) NOT NULL,
  `terms` json NOT NULL,
  `category_code` varchar(50) DEFAULT NULL,
  `sort_order` int NOT NULL DEFAULT '0',
  `status` tinyint NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_name` (`name`),
  KEY `idx_status_sort` (`status`,`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='官方精选关键词组（后台维护，应用只读）';

-- ── opportunity_structured_candidates ──
CREATE TABLE `opportunity_structured_candidates` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `notice_pk` int NOT NULL COMMENT '公告主键（= notice_public.notice_pk）',
  `platform_name` varchar(120) DEFAULT NULL,
  `source_chars` int NOT NULL DEFAULT '0' COMMENT '参与抽取的原文长度',
  `status` varchar(20) NOT NULL DEFAULT 'pending' COMMENT 'pending/confirmed/rejected',
  `summary_zh` longtext,
  `summary_en` longtext,
  `incoterm` varchar(255) DEFAULT NULL,
  `payment_terms` varchar(255) DEFAULT NULL,
  `delivery_days_required` int DEFAULT NULL,
  `contract_duration_days` int DEFAULT NULL,
  `timeline` json DEFAULT NULL,
  `items_json` json DEFAULT NULL,
  `requirements_json` json DEFAULT NULL,
  `items_count` int NOT NULL DEFAULT '0',
  `req_count` int NOT NULL DEFAULT '0',
  `model` varchar(80) DEFAULT NULL,
  `prompt_version` varchar(40) DEFAULT NULL,
  `input_hash` char(64) DEFAULT NULL,
  `error` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `budget_amount` decimal(20,2) DEFAULT NULL COMMENT '预算/合同总额（单值才填）',
  `budget_currency` char(3) DEFAULT NULL COMMENT 'ISO 4217 币种',
  `budget_text` varchar(500) DEFAULT NULL COMMENT '原文金额表述（区间/待定也保留）',
  `contacts_json` json DEFAULT NULL COMMENT '联系人数组',
  `contacts_count` int NOT NULL DEFAULT '0',
  `contact_name` varchar(255) DEFAULT NULL COMMENT '主联系人（列表展示）',
  `contact_email` varchar(255) DEFAULT NULL,
  `contact_phone` varchar(80) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_version` (`notice_pk`,`prompt_version`),
  KEY `idx_status_id` (`status`,`id`),
  KEY `idx_platform` (`platform_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── orders ──
CREATE TABLE `orders` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `order_no` varchar(80) NOT NULL COMMENT '业务单号；SO/SV/LE/TR 前缀保留（支付回调与对账按前缀路由）',
  `user_id` bigint unsigned NOT NULL COMMENT '下单用户（四种业务下单入口均已强制登录）',
  `product_kind` varchar(16) NOT NULL COMMENT 'plan/service/material/bundle/course，取值见 shared/constants/product-kind',
  `product_code` varchar(64) NOT NULL COMMENT '目录主键（service 含 svc_ 前缀；material/bundle 为剥前缀后的主键；course 为课程 id）',
  `product_name` varchar(255) NOT NULL DEFAULT '' COMMENT '下单时的商品名快照：目录改名不影响历史单',
  `unit_price` decimal(10,2) NOT NULL COMMENT '单价；培训/服务为 ×数量 前的单价，会员/学习为同 amount',
  `quantity` int unsigned NOT NULL DEFAULT '1' COMMENT '数量：培训=人数，其余恒 1',
  `amount` decimal(10,2) NOT NULL COMMENT '应付总额（已含升级差价、年包抵扣后的实付）',
  `currency` varchar(10) NOT NULL DEFAULT 'CNY',
  `status` varchar(20) NOT NULL DEFAULT 'pending' COMMENT 'pending/paid/closed/failed/refunded/expired，取值见 shared/constants/order-status。用 varchar 而非 enum：状态集合跨四业务且会继续增（部分退款/发票态），enum 每加一次要 DDL 锁表',
  `provider` varchar(20) NOT NULL COMMENT 'alipay/wechat/mock；增值服务原表无渠道列，回填时写 service',
  `provider_trade_no` varchar(120) DEFAULT NULL,
  `pay_url` text COMMENT '渠道下单返回的支付跳转地址（支付宝为 redirect 前的网关值）',
  `qr_code_url` text COMMENT '渠道二维码原文，响应时按需转 data URL',
  `order_type` varchar(20) NOT NULL DEFAULT 'new' COMMENT 'new/upgrade/renew',
  `original_order_no` varchar(80) DEFAULT NULL COMMENT '升级/抵扣的来源单号（核销锚点）',
  `industry_code` varchar(32) DEFAULT NULL COMMENT '行业墙 L1 快照（购买时选定）',
  `granted_subscription_id` bigint unsigned DEFAULT NULL COMMENT '履约外键：本单发放的订阅（会员单 / 赠订阅的服务单）',
  `granted_registration_id` bigint unsigned DEFAULT NULL COMMENT '履约外键：培训报名行',
  `items_snapshot` json DEFAULT NULL COMMENT '这笔交易的构成快照：打包套餐的 includedIds、培训的 schedule_id、服务的 sale_mode 等',
  `raw_request` json DEFAULT NULL COMMENT '渠道下单原文（排障/纠纷取证）',
  `raw_notify` json DEFAULT NULL COMMENT '支付回调原文',
  `paid_at` datetime DEFAULT NULL,
  `expires_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  `refund_amount` decimal(10,2) DEFAULT NULL COMMENT '累计退款额；NULL=未退过，全额退=amount',
  `refunded_at` datetime DEFAULT NULL COMMENT '最近一次退款时间',
  `admin_note` varchar(255) DEFAULT NULL COMMENT '后台人工备注（核销说明/赠送/改价缘由）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_orders_order_no` (`order_no`),
  KEY `idx_orders_user_created` (`user_id`,`created_at`),
  KEY `idx_orders_status_created` (`status`,`created_at`),
  KEY `idx_orders_kind_code` (`product_kind`,`product_code`),
  KEY `idx_orders_status_expires` (`status`,`expires_at`),
  CONSTRAINT `orders_chk_1` CHECK (((`granted_subscription_id` is null) or (`granted_registration_id` is null))),
  CONSTRAINT `orders_chk_2` CHECK ((`provider` in (_utf8mb4'alipay',_utf8mb4'wechat',_utf8mb4'mock')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='统一订单头：钱与状态。四张旧订单表的收敛目标，明细构成见 items_snapshot';

-- ── password_resets ──
CREATE TABLE `password_resets` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL,
  `phone` varchar(20) DEFAULT NULL,
  `code` varchar(128) NOT NULL,
  `code_type` varchar(20) NOT NULL,
  `expires_at` datetime NOT NULL,
  `used` tinyint(1) NOT NULL DEFAULT '0',
  `attempts` int NOT NULL DEFAULT '0',
  `ip` varchar(45) DEFAULT NULL,
  `email_sent` tinyint(1) NOT NULL DEFAULT '0',
  `email_error` varchar(500) DEFAULT NULL,
  `sms_sent` tinyint(1) NOT NULL DEFAULT '0',
  `sms_error` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`),
  KEY `idx_code_type_lookup` (`user_id`,`code_type`,`used`,`expires_at`,`created_at`),
  KEY `idx_phone_lookup` (`phone`,`code_type`,`used`,`expires_at`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='验证码下发表';

-- ── payment_provider_configs ──
CREATE TABLE `payment_provider_configs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `provider` enum('alipay','wechat') NOT NULL,
  `mode` varchar(30) NOT NULL DEFAULT 'mock',
  `app_id` varchar(190) DEFAULT NULL,
  `merchant_id` varchar(190) DEFAULT NULL,
  `notify_url` varchar(500) DEFAULT NULL,
  `return_url` varchar(500) DEFAULT NULL,
  `public_key` text,
  `private_key_ref` text,
  `cert_ref` varchar(500) DEFAULT NULL,
  `is_active` tinyint NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_provider_mode` (`provider`,`mode`),
  KEY `idx_provider_active` (`provider`,`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='支付信息配置';

-- ── perf_action ──
CREATE TABLE `perf_action` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `sheet_id` bigint unsigned NOT NULL,
  `seq` int NOT NULL DEFAULT '0',
  `node` varchar(24) NOT NULL COMMENT '所在节点',
  `action` varchar(24) NOT NULL COMMENT 'ACK/SUBMIT/LEADER_CONFIRM/HR_APPROVE/…',
  `actor_account_id` int unsigned NOT NULL,
  `actor_employee_id` int unsigned DEFAULT NULL,
  `actor_name` varchar(100) NOT NULL DEFAULT '',
  `from_status` varchar(24) NOT NULL,
  `to_status` varchar(24) NOT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `ip` varchar(64) DEFAULT NULL,
  `ua` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_perf_action_sheet` (`sheet_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='考核单流程留痕';

-- ── perf_cycle ──
CREATE TABLE `perf_cycle` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `cycle_month` char(7) NOT NULL COMMENT 'YYYY-MM',
  `template_id` bigint unsigned NOT NULL,
  `start_at` date NOT NULL,
  `end_at` date NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'active' COMMENT 'active=进行中 closed=已关闭',
  `remark` varchar(300) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_perf_cycle_month_tpl` (`cycle_month`,`template_id`),
  KEY `idx_perf_cycle_month` (`cycle_month`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='月度考核周期';

-- ── perf_grade ──
CREATE TABLE `perf_grade` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `template_id` bigint unsigned NOT NULL,
  `seq` int NOT NULL DEFAULT '0',
  `min_score` decimal(5,2) NOT NULL,
  `max_score` decimal(5,2) NOT NULL,
  `grade_name` varchar(20) NOT NULL COMMENT 'A+ 卓越 / B 合格 …',
  `coefficient` decimal(4,2) NOT NULL COMMENT '绩效系数',
  `meaning` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_perf_grade_tpl` (`template_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='绩效得分-等级-系数表';

-- ── perf_group ──
CREATE TABLE `perf_group` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(60) NOT NULL COMMENT '考核组名（研发/销售/职能…）',
  `remark` varchar(300) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_perf_group_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='绩效考核组';

-- ── perf_sheet ──
CREATE TABLE `perf_sheet` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `cycle_id` bigint unsigned NOT NULL,
  `employee_id` int unsigned NOT NULL,
  `template_id` bigint unsigned NOT NULL,
  `template_version` int unsigned NOT NULL DEFAULT '1',
  `status` varchar(24) NOT NULL DEFAULT 'ack_pending' COMMENT 'ack_pending/ack_objected/filling/leader_review/hr_review/employee_sign/ceo_sign/archived/voided',
  `base_salary` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT '绩效工资基数（生成时快照）',
  `ack_at` datetime DEFAULT NULL,
  `ack_objection` varchar(500) DEFAULT NULL,
  `scored_at` datetime DEFAULT NULL,
  `total_score` decimal(5,2) DEFAULT NULL COMMENT '各项得分之和',
  `grade` varchar(20) DEFAULT NULL,
  `coefficient` decimal(4,2) DEFAULT NULL,
  `reward` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT '专项奖励',
  `adjustment` decimal(10,2) NOT NULL DEFAULT '0.00' COMMENT '其他经制度确认的调整',
  `payable` decimal(10,2) DEFAULT NULL COMMENT '应发绩效工资',
  `improvement` text COMMENT '绩效改进事项',
  `locked_at` datetime DEFAULT NULL COMMENT '归档锁定时间',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_perf_sheet_cycle_emp` (`cycle_id`,`employee_id`),
  KEY `idx_perf_sheet_emp` (`employee_id`),
  KEY `idx_perf_sheet_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='员工月度考核单';

-- ── perf_sheet_item ──
CREATE TABLE `perf_sheet_item` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `sheet_id` bigint unsigned NOT NULL,
  `seq` int NOT NULL DEFAULT '0',
  `dimension` varchar(30) NOT NULL DEFAULT '',
  `name` varchar(200) NOT NULL,
  `weight` decimal(5,2) NOT NULL,
  `target_desc` text,
  `score_rule` text,
  `data_source` varchar(300) DEFAULT NULL,
  `allow_bands` tinyint NOT NULL DEFAULT '0',
  `bands_json` json DEFAULT NULL COMMENT '档位快照 [{label,min,max,score}]',
  `actual_desc` mediumtext COMMENT '实际完成（员工填写的证据说明）',
  `self_score` decimal(5,2) DEFAULT NULL COMMENT '员工自评',
  `leader_score` decimal(5,2) DEFAULT NULL COMMENT '直属领导评分',
  `boss_score` decimal(5,2) DEFAULT NULL COMMENT '老板最终评分',
  `score` decimal(5,2) DEFAULT NULL COMMENT '最终得分（员工填、领导可改）',
  PRIMARY KEY (`id`),
  KEY `idx_perf_sheet_item` (`sheet_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='考核单指标明细（模板快照）';

-- ── perf_sheet_subitem ──
CREATE TABLE `perf_sheet_subitem` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `item_id` bigint unsigned NOT NULL COMMENT 'perf_sheet_item.id',
  `seq` int NOT NULL DEFAULT '0',
  `name` varchar(200) NOT NULL,
  `max_score` decimal(5,2) NOT NULL,
  `score_rule` text,
  `allow_bands` tinyint NOT NULL DEFAULT '0',
  `bands_json` json DEFAULT NULL,
  `score` decimal(5,2) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_perf_sheet_subitem` (`item_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='考核单子项明细';

-- ── perf_signature ──
CREATE TABLE `perf_signature` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `sheet_id` bigint unsigned NOT NULL,
  `node` varchar(24) NOT NULL COMMENT 'employee_ack/leader/employee_result/ceo',
  `account_id` int unsigned NOT NULL,
  `employee_id` int unsigned DEFAULT NULL,
  `signer_name` varchar(100) NOT NULL,
  `signed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `ip` varchar(64) DEFAULT NULL,
  `ua` varchar(500) DEFAULT NULL,
  `content_hash` char(64) NOT NULL COMMENT '签字时单据内容摘要',
  PRIMARY KEY (`id`),
  KEY `idx_perf_signature_sheet` (`sheet_id`,`node`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='签字回执';

-- ── perf_template ──
CREATE TABLE `perf_template` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `group_id` int unsigned DEFAULT NULL COMMENT '适用考核组；NULL=全员',
  `name` varchar(120) NOT NULL COMMENT '模板名（含岗位口径）',
  `company_name` varchar(120) NOT NULL DEFAULT '' COMMENT '页脚公司名',
  `version` int unsigned NOT NULL DEFAULT '1' COMMENT '版本号，发布时锁定',
  `effective_month` char(7) NOT NULL COMMENT '生效月份 YYYY-MM',
  `status` tinyint NOT NULL DEFAULT '0' COMMENT '0=草稿 1=已发布',
  `remark` varchar(300) DEFAULT NULL,
  `published_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_perf_template_effective` (`effective_month`,`status`),
  KEY `idx_perf_template_group` (`group_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='绩效考核模板（含版本）';

-- ── perf_template_band ──
CREATE TABLE `perf_template_band` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `owner_type` varchar(8) NOT NULL COMMENT 'item=指标项 subitem=子项',
  `owner_id` bigint unsigned NOT NULL,
  `seq` int NOT NULL DEFAULT '0',
  `label` varchar(60) NOT NULL COMMENT '档位名（≥120,000元）',
  `min_val` decimal(12,2) DEFAULT NULL COMMENT '档位下界（可空=只做展示）',
  `max_val` decimal(12,2) DEFAULT NULL,
  `score` decimal(5,2) NOT NULL COMMENT '该档得分',
  `note` varchar(200) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_perf_band_owner` (`owner_type`,`owner_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='指标/子项分档';

-- ── perf_template_block ──
CREATE TABLE `perf_template_block` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `template_id` bigint unsigned NOT NULL,
  `kind` varchar(16) NOT NULL COMMENT 'rule=计分规则 scope=岗位口径 note=加分/负面事件',
  `seq` int NOT NULL DEFAULT '0',
  `heading` varchar(120) DEFAULT NULL,
  `body` mediumtext NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_perf_block_tpl` (`template_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='模板制度文本块';

-- ── perf_template_item ──
CREATE TABLE `perf_template_item` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `template_id` bigint unsigned NOT NULL,
  `seq` int NOT NULL DEFAULT '0',
  `dimension` varchar(30) NOT NULL DEFAULT '' COMMENT '维度：业绩/专业能力/团队合作/学习',
  `name` varchar(200) NOT NULL COMMENT '考核指标',
  `weight` decimal(5,2) NOT NULL COMMENT '权重=该项满分',
  `target_desc` text COMMENT '目标/合格线',
  `score_rule` text COMMENT '结果对应分数（分档规则文本）',
  `data_source` varchar(300) DEFAULT NULL COMMENT '数据来源',
  `allow_bands` tinyint NOT NULL DEFAULT '0' COMMENT '1=得分只能从档位选',
  PRIMARY KEY (`id`),
  KEY `idx_perf_item_tpl` (`template_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='考核指标项';

-- ── perf_template_subitem ──
CREATE TABLE `perf_template_subitem` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `item_id` bigint unsigned NOT NULL,
  `seq` int NOT NULL DEFAULT '0',
  `name` varchar(200) NOT NULL COMMENT '子项名（数量分/质量分…）',
  `max_score` decimal(5,2) NOT NULL,
  `score_rule` text,
  `allow_bands` tinyint NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_perf_subitem_item` (`item_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='考核指标子项';

-- ── plan_benefits ──
CREATE TABLE `plan_benefits` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `plan_code` varchar(64) NOT NULL COMMENT 'FK crm_plan_catalog：这一格属于哪档套餐',
  `benefit_code` varchar(64) NOT NULL COMMENT 'FK crm_benefit_catalog：这一格是哪个权益',
  `value_level` int DEFAULT NULL COMMENT '层级值：布尔行只允许 0/1；枚举行 0..4，含义查权益目录 level_dict',
  `value_num` int DEFAULT NULL COMMENT '额度值：正整数=数量；-1=不限（全库唯一的不限表达，禁止用大数字冒充）；0=该档明确无额度（如普通用户免费额度 0 条）',
  `value_amount` decimal(10,2) DEFAULT NULL COMMENT '金额值：0.00=该档包含/免费；正数=该档会员价',
  `note_zh` varchar(255) DEFAULT NULL COMMENT '格级边界说明，如"批量下载按增值服务计费"，前端锁定态提示直接渲染',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_plan_benefit` (`plan_code`,`benefit_code`),
  KEY `idx_benefit` (`benefit_code`,`plan_code`),
  CONSTRAINT `fk_pb_benefit` FOREIGN KEY (`benefit_code`) REFERENCES `benefit_catalog` (`benefit_code`),
  CONSTRAINT `fk_pb_plan` FOREIGN KEY (`plan_code`) REFERENCES `plan_catalog` (`plan_code`),
  CONSTRAINT `chk_one_value` CHECK (((((`value_level` is not null) + (`value_num` is not null)) + (`value_amount` is not null)) = 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='套餐权益矩阵表';

-- ── plan_catalog ──
CREATE TABLE `plan_catalog` (
  `plan_code` varchar(64) NOT NULL COMMENT '套餐稳定机器码，下架不复用',
  `name_en` varchar(40) NOT NULL COMMENT '官网档位英文名：STARTER/PRO/UNLIMITED/BUSINESS/ADVISOR/ENTERPRISE',
  `name_zh` varchar(80) NOT NULL COMMENT '官网档位中文名',
  `positioning_zh` varchar(255) NOT NULL COMMENT '核心定位一句话，用于套餐卡副标题',
  `price` decimal(10,2) NOT NULL COMMENT '官网标价；price_mode=free 时必为 0.00，price_mode=contact 时亦 0.00 且不得用于展示或计费',
  `price_mode` enum('fixed','contact','free') NOT NULL DEFAULT 'fixed' COMMENT 'fixed=明码标价可自助支付；contact=商务报价、必须转销售不得开单；free=普通用户档（不售卖、不得建订阅）',
  `price_incl_tax` tinyint(1) DEFAULT NULL COMMENT '含税口径 1=含税/0=未税/NULL=未定（付款页定稿前恒 NULL）；NULL 期间本表价格仅作报价参考、不得开票，不阻止自助成交（决策记录：docs/数据库设计/权益体系-数据库设计总览.md §5.2）',
  `currency` varchar(10) NOT NULL DEFAULT 'CNY',
  `billing_period_days` int DEFAULT NULL COMMENT '计费周期天数，365=年付；NULL=一次性交付或按合同约定',
  `commercial_tier` enum('L1','L2','L3','L4','L5','L6') NOT NULL COMMENT '商业层级（数据体验/个人专业/企业智能/企业顾问/项目服务/数据授权），仅用于商品归组与报表，不作门控依据',
  `cta_i18n_key` varchar(64) NOT NULL COMMENT '官网按钮的 i18n 键',
  `badge` enum('none','most_popular','best_value','custom') NOT NULL DEFAULT 'none' COMMENT '官网角标：无/最受欢迎/企业推荐/定制方案',
  `sort_order` int NOT NULL DEFAULT '0' COMMENT '官网六卡横向顺序',
  `is_active` tinyint(1) NOT NULL DEFAULT '1' COMMENT '1=在售；调价必须新版本行+旧行下架，禁止原地改已成交价',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  `upgrade_credit_days` smallint DEFAULT NULL COMMENT '升级全额抵扣窗口天数：自订阅生效起 N 天内升级按补差价（=已付款全额抵扣），超窗口不给抵扣改按目标档原价新购；NULL=本档不承诺抵扣（沿用补差价）；来源：docs/云境产品服务权益报价表_260928.xlsx 个人体验版/个人标准版行',
  PRIMARY KEY (`plan_code`),
  KEY `idx_active_sort` (`is_active`,`sort_order`),
  KEY `idx_tier` (`commercial_tier`),
  CONSTRAINT `chk_price_mode` CHECK (((`price_mode` <> _utf8mb4'fixed') or (`price` > 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='套餐目录表：仅承担商品属性，不承载权益内容';

-- ── plan_subscriptions ──
CREATE TABLE `plan_subscriptions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `owner_user_id` bigint unsigned NOT NULL COMMENT '订阅归属人（企业档为主账号）；单轨非空',
  `plan_code` varchar(64) NOT NULL COMMENT 'FK crm_plan_catalog：买了哪档',
  `source_order_no` varchar(80) NOT NULL COMMENT '成交订单号，非空硬约束——无订单来源的订阅禁止存在，退款与对账唯一锚点',
  `price_paid` decimal(10,2) NOT NULL COMMENT '实付金额快照（升级补差时不等于套餐标价），财务口径',
  `currency` varchar(10) NOT NULL DEFAULT 'CNY',
  `status` enum('active','expired','cancelled','refunded') NOT NULL DEFAULT 'active' COMMENT '仅 active 享有权益门控',
  `started_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expires_at` datetime DEFAULT NULL COMMENT '到期时间；NULL=永久（结构预留，当前各档均年付）',
  `replaced_by_id` bigint unsigned DEFAULT NULL COMMENT '升级链指针：本单被哪一单替代，可 JOIN 追溯承接关系',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  `industry_code` varchar(32) DEFAULT NULL COMMENT 'L1 品目大类节点码（UGT-01…）',
  PRIMARY KEY (`id`),
  KEY `idx_owner_status` (`owner_user_id`,`status`,`expires_at`),
  KEY `idx_plan` (`plan_code`),
  KEY `idx_source_order` (`source_order_no`),
  KEY `fk_sub_replaced__p3` (`replaced_by_id`),
  CONSTRAINT `fk_sub_plan__p3` FOREIGN KEY (`plan_code`) REFERENCES `plan_catalog` (`plan_code`),
  CONSTRAINT `fk_sub_replaced__p3` FOREIGN KEY (`replaced_by_id`) REFERENCES `plan_subscriptions` (`id`),
  CONSTRAINT `plan_subscriptions_chk_1` CHECK (((`expires_at` is null) or (`expires_at` > `started_at`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='套餐订阅表：记录用户对套餐的每一次购买事实（归属人、成交订单号、实付与席位快照、有效期与状态、升级链）';

-- ── platform ──
CREATE TABLE `platform` (
  `id` smallint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `code` varchar(32) NOT NULL COMMENT '程序标识：采集通道码，唯一',
  `short_name` varchar(40) NOT NULL COMMENT '展示简称，唯一',
  `name_cn` varchar(100) DEFAULT NULL COMMENT '来源网站中文名（展示/检索用）',
  `name_zh` varchar(100) NOT NULL COMMENT '来源网站名称',
  `aliases` text,
  `country_code` char(2) DEFAULT NULL COMMENT '所属国家 ISO2',
  `base_url` varchar(255) DEFAULT NULL COMMENT '首页地址（不是公告详情页）',
  `fetch_mode` varchar(20) DEFAULT NULL COMMENT '采集方式：API/HTML/RSS/FILE',
  `adapter_status` tinyint NOT NULL DEFAULT '0' COMMENT '适配进度：0未开始 1进行中 2已跑通',
  `owner` varchar(64) DEFAULT NULL COMMENT '负责人',
  `enabled` tinyint NOT NULL DEFAULT '1' COMMENT '是否启用：1启用 0停用',
  `account` varchar(120) DEFAULT NULL COMMENT '来源网站登录账号（采集用）',
  `password` varchar(255) DEFAULT NULL COMMENT '来源网站登录密码（采集用，建议加密）',
  `note` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT '备注',
  `created_at` bigint NOT NULL DEFAULT '0' COMMENT '创建时间（epoch 秒）',
  `updated_at` bigint NOT NULL DEFAULT '0' COMMENT '更新时间（epoch 秒）',
  `country_scope` varchar(16) DEFAULT NULL COMMENT '覆盖范围：SINGLE单国 / MULTI多国 / GLOBAL全球；国家码为空时用它表达',
  `site_type` varchar(16) DEFAULT NULL COMMENT '站点类型：OFFICIAL官方平台 / AGGREGATOR聚合站 / INTL_ORG国际组织 / LOCAL_GOV地方机构 / OTHER其他',
  `access_tags` json DEFAULT NULL COMMENT '访问约束标签数组：login / session_cookie / token_bootstrap / captcha / cloudflare / geo_block / browser_render / tls_block',
  `egress_region` varchar(24) DEFAULT NULL COMMENT '所需采集出口：DIRECT直连 / PROXY需走代理 / 国家或地区码如 IN；空=未登记',
  `disabled_reason` varchar(500) DEFAULT NULL COMMENT '停用原因（enabled=0 时填写）',
  `description` varchar(500) DEFAULT NULL COMMENT '一句话站点说明',
  `known_limitations` text COMMENT '源站已知限制/数据事实（不是采集错误，如“预告无截止时间”）',
  `last_verified_at` bigint DEFAULT NULL COMMENT '最近一次实际验证时间（epoch 秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_code` (`code`),
  UNIQUE KEY `uq_short_name` (`short_name`),
  KEY `idx_country` (`country_code`),
  KEY `idx_adapter` (`adapter_status`),
  KEY `idx_enabled` (`enabled`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='来源网站字典';

-- ── platform_notice_guard ──
CREATE TABLE `platform_notice_guard` (
  `notice_id` bigint unsigned NOT NULL COMMENT '平台行在 bid_notices.id 的落位（本表主键）',
  `reference` varchar(100) NOT NULL COMMENT 'OSPR-{年}-{id} 唯一编号快照，供对账定位',
  `user_id` int DEFAULT NULL COMMENT '创建者 user_id 快照，对账时校验主行归属未被改写',
  `expected_notice_type` varchar(16) NOT NULL DEFAULT 'RFQ' COMMENT '预期公告类型码（按发布方式映射：RFQ/ITB/RFP/EOI）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '登记时间',
  PRIMARY KEY (`notice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台公告守护登记表';

-- ── platform_run ──
CREATE TABLE `platform_run` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `platform_id` smallint unsigned NOT NULL COMMENT '哪个来源（platform.id）',
  `run_type` varchar(16) NOT NULL DEFAULT 'daily' COMMENT 'daily=每日采集 / refetch=回源补抓',
  `runner_id` varchar(80) DEFAULT NULL COMMENT '执行采集的节点 ID（DC_RUNNER_ID，缺省 hostname）',
  `runner_owner` varchar(64) DEFAULT NULL COMMENT '执行节点登记的负责人（DC_RUNNER_OWNER）',
  `runner_host` varchar(128) DEFAULT NULL COMMENT '执行节点主机名（DC_RUNNER_HOST 或 hostname）',
  `started_at` bigint NOT NULL COMMENT '开始时刻（UTC）',
  `finished_at` bigint DEFAULT NULL COMMENT '结束时刻（UTC）',
  `fetched` int NOT NULL DEFAULT '0' COMMENT '尝试抓取条数',
  `discovered` int NOT NULL DEFAULT '0' COMMENT '本次发现的公告数（refs）',
  `collected` int NOT NULL DEFAULT '0' COMMENT '本次抓取成功且通过前置校验的公告数（不含 rejected）',
  `rejected` int NOT NULL DEFAULT '0' COMMENT '前置校验拦截、未入库的公告数',
  `skipped` int NOT NULL DEFAULT '0' COMMENT '未进入抓取的跳过总数（与下方各类为汇总关系）',
  `skipped_seen` int NOT NULL DEFAULT '0' COMMENT '因最近已采/JSONL 已有输出而跳过',
  `skipped_circuit` int NOT NULL DEFAULT '0' COMMENT '因限流/连接熔断跳过',
  `skipped_expired` int NOT NULL DEFAULT '0' COMMENT '因公告已过期按策略跳过',
  `skipped_final` int NOT NULL DEFAULT '0' COMMENT '终态公告无法关联原公告而跳过',
  `skipped_title_missing` int NOT NULL DEFAULT '0' COMMENT '重试后仍无标题而跳过/拦截',
  `skipped_duplicate` int NOT NULL DEFAULT '0' COMMENT '同一轮发现重复 source_key 而跳过',
  `inserted` int NOT NULL DEFAULT '0' COMMENT '新入库条数',
  `updated` int NOT NULL DEFAULT '0' COMMENT '更新条数',
  `failed` int NOT NULL DEFAULT '0' COMMENT '失败条数',
  `empty_body` int NOT NULL DEFAULT '0' COMMENT '正文为空条数（质量关键指标：HTTP 成功≠内容健康）',
  `error_sample` json DEFAULT NULL COMMENT '前 10 条失败的 URL 与原因',
  `error` varchar(500) DEFAULT NULL COMMENT '整体失败摘要（站点改版/证书过期等）',
  `error_kind` varchar(32) DEFAULT NULL COMMENT '粗粒度错误分类：captcha/cloudflare/rate_limit/tls/timeout/network/http_403/parse/other',
  PRIMARY KEY (`id`),
  KEY `idx_platform_started` (`platform_id`,`started_at`),
  KEY `idx_platform_run_runner_started` (`runner_id`,`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='采集运行记录：派生值（最近成功时间/连续失败）从本表现算';

-- ── procurement_attachments ──
CREATE TABLE `procurement_attachments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `project_id` int unsigned NOT NULL COMMENT '关联 procurement_projects.id',
  `version_no` int unsigned NOT NULL DEFAULT '0' COMMENT '绑定的确认版本（0=草稿期；确认后附件随版本冻结）',
  `kind` varchar(20) NOT NULL DEFAULT 'requirement' COMMENT '类型：requirement/tech_doc/bom/drawing/sample/other',
  `filename` varchar(255) NOT NULL COMMENT '原始文件名',
  `file_key` varchar(255) NOT NULL COMMENT 'upload_files 字节入库文件名',
  `file_hash` char(64) NOT NULL COMMENT '文件哈希（sha256，版本校验依据）',
  `size_bytes` int unsigned NOT NULL COMMENT '文件大小',
  `uploaded_by` int unsigned NOT NULL COMMENT '上传账号',
  `uploaded_at` int unsigned NOT NULL COMMENT '上传时间（秒）',
  `lot_no` varchar(20) DEFAULT NULL COMMENT '所属标包号（NULL=项目级/未分包）；按业务编号而非 lot_id，避免标包重建后悬空',
  PRIMARY KEY (`id`),
  KEY `idx_patt_project` (`project_id`,`version_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='需求附件（图纸/技术需求书/BOM/样品照片）：字节入库+哈希，随版本冻结';

-- ── procurement_authorizations ──
CREATE TABLE `procurement_authorizations` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `project_id` int unsigned NOT NULL COMMENT '关联 procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '绑定的需求版本（版本变更授权失效须重签=授权书第五条）',
  `letter_template_version` varchar(8) NOT NULL DEFAULT 'v1' COMMENT '授权书模板版本',
  `letter_hash` char(64) NOT NULL COMMENT '签署所依据的授权书内容哈希（sha256）',
  `method` varchar(16) NOT NULL DEFAULT 'upload_scan' COMMENT '签署方式：upload_scan=签字盖章扫描件+在线确认',
  `scan_file_key` varchar(255) NOT NULL COMMENT '签字盖章扫描件（upload_files）',
  `scan_file_hash` char(64) NOT NULL COMMENT '扫描件哈希（sha256）',
  `signer_name` varchar(128) NOT NULL COMMENT '授权代表姓名',
  `signer_uid` int unsigned NOT NULL COMMENT '平台账号',
  `signed_at` int unsigned NOT NULL COMMENT '在线确认时刻（秒）',
  `confirm_ip` varchar(64) DEFAULT NULL COMMENT '在线确认 IP',
  `status` varchar(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/verified/rejected',
  `verified_by` varchar(64) DEFAULT NULL COMMENT '核验人',
  `verified_at` int unsigned DEFAULT NULL COMMENT '核验时间（秒）',
  `reject_reason` varchar(255) DEFAULT NULL COMMENT '核验拒绝原因',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `updated_at` int unsigned NOT NULL COMMENT '更新时间（秒）',
  `callback_id` varchar(64) DEFAULT NULL COMMENT '核验回调幂等键（X-Review-Request-Id）；NULL=历史直写数据',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pauth_callback` (`project_id`,`version_no`,`callback_id`),
  KEY `idx_pauth_project` (`project_id`,`version_no`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='发布授权书（流程第4/5步）：系统生成带编号授权书→签字盖章上传→在线确认→云境核验';

-- ── procurement_award_lots ──
CREATE TABLE `procurement_award_lots` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `project_id` bigint unsigned NOT NULL,
  `version_no` int unsigned NOT NULL,
  `tender_id` bigint unsigned NOT NULL,
  `lot_id` bigint unsigned NOT NULL,
  `response_id` bigint unsigned NOT NULL,
  `supplier_id` bigint unsigned NOT NULL,
  `amount` decimal(18,2) DEFAULT NULL,
  `currency` varchar(8) DEFAULT NULL,
  `reason` varchar(500) NOT NULL,
  `decided_by` bigint unsigned NOT NULL,
  `created_ts` bigint unsigned NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_award_lot` (`project_id`,`version_no`,`lot_id`),
  KEY `idx_award_lot_response` (`response_id`),
  KEY `idx_award_lot_supplier` (`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='按标包定标结果；一条标包一行';

-- ── procurement_awards ──
CREATE TABLE `procurement_awards` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `project_id` int unsigned NOT NULL COMMENT 'procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '定标对应需求版本',
  `tender_id` int unsigned NOT NULL COMMENT 'procurement_tenders.id',
  `kind` varchar(16) NOT NULL DEFAULT 'award' COMMENT 'award/shortlist/lta_holder（P0 仅 award）',
  `response_id` bigint unsigned DEFAULT NULL COMMENT 'procurement_responses.id',
  `supplier_id` int unsigned NOT NULL COMMENT 'supplier.id',
  `amount` decimal(20,2) DEFAULT NULL COMMENT '定标金额（响应汇总）',
  `currency` varchar(10) DEFAULT NULL COMMENT '币种',
  `reason` varchar(500) NOT NULL COMMENT '定标理由（对外摘要）',
  `decided_by` bigint unsigned NOT NULL COMMENT '采购方账号 users.id',
  `approved_by` varchar(64) DEFAULT NULL COMMENT 'P1 审批人留痕',
  `approved_ts` int unsigned DEFAULT NULL COMMENT 'P1 审批时间',
  `created_ts` int unsigned NOT NULL COMMENT '定标时间（秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_award_project_version_kind_supplier` (`project_id`,`version_no`,`kind`,`supplier_id`),
  KEY `idx_award_supplier` (`supplier_id`,`created_ts`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='定标结果（P0 单家中标，服务层保证 award 唯一）';

-- ── procurement_buyer_verifications ──
CREATE TABLE `procurement_buyer_verifications` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `buyer_id` int unsigned NOT NULL COMMENT '关联 procurement_buyers.id',
  `kind` varchar(16) NOT NULL COMMENT '核验维度：identity/fund/authorization',
  `result` varchar(16) NOT NULL COMMENT '结论：pass/need_info/reject',
  `evidence_file_key` varchar(255) DEFAULT NULL COMMENT '证据文件（upload_files）',
  `evidence_hash` char(64) DEFAULT NULL COMMENT '证据文件哈希',
  `reviewer` varchar(64) NOT NULL COMMENT '核验人（云境审核员）',
  `note` varchar(500) DEFAULT NULL COMMENT '核验说明',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `callback_id` varchar(64) DEFAULT NULL COMMENT '核验回调幂等键（X-Review-Request-Id）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_buyer_verify_callback` (`buyer_id`,`callback_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='采购方核验留痕：每次核验独立成行，可追溯证据与结论';

-- ── procurement_buyers ──
CREATE TABLE `procurement_buyers` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `user_id` int unsigned NOT NULL COMMENT '平台账号（一个账号一个采购主体）',
  `org_name` varchar(255) NOT NULL COMMENT '采购主体完整法定名称',
  `buyer_role` varchar(32) NOT NULL DEFAULT 'end_buyer' COMMENT '采购权限：end_buyer/authorized_agent/general_contractor/intermediary',
  `country` varchar(80) DEFAULT NULL COMMENT '注册国家',
  `reg_no` varchar(120) DEFAULT NULL COMMENT '注册号码',
  `reg_no_type` varchar(24) NOT NULL DEFAULT 'uscc' COMMENT '注册标识类型（uscc/hk_br/hk_cr/overseas_reg/tax_id/other）',
  `reg_no_norm` varchar(64) DEFAULT NULL COMMENT '注册标识归一号码（去分隔符转大写，仅查重用）',
  `tax_no` varchar(120) DEFAULT NULL COMMENT '税务编号',
  `website` varchar(255) DEFAULT NULL COMMENT '官方网站',
  `official_email` varchar(200) DEFAULT NULL COMMENT '企业邮箱',
  `official_phone` varchar(50) DEFAULT NULL COMMENT '联系电话',
  `external_rules` varchar(255) DEFAULT NULL COMMENT '须遵守的外部采购规则（世行/联合国/政府等）',
  `license_file_key` varchar(255) DEFAULT NULL COMMENT '营业执照/注册文件（upload_files 文件名）',
  `license_file_hash` char(64) DEFAULT NULL COMMENT '执照文件哈希（sha256）',
  `status` varchar(16) NOT NULL DEFAULT 'pending' COMMENT '认证状态：pending/verified/need_info/restricted（未认证可存草稿不可发布）',
  `verified_by` varchar(64) DEFAULT NULL COMMENT '核验人',
  `verified_at` int unsigned DEFAULT NULL COMMENT '核验时间（秒）',
  `verify_note` varchar(500) DEFAULT NULL COMMENT '核验意见/需补充说明',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `updated_at` int unsigned NOT NULL COMMENT '更新时间（秒）',
  `agent_auth_file_key` varchar(255) DEFAULT NULL COMMENT '代理采购授权文件（upload_files 文件名，F01 第7项）',
  `agent_auth_file_hash` char(64) DEFAULT NULL COMMENT '授权文件 sha256（版本/防篡改）',
  `auth_contact_name` varchar(120) DEFAULT NULL COMMENT '授权联系人姓名（谁可发布/修改/确认结果，F01 第13项）',
  `auth_contact_phone` varchar(50) DEFAULT NULL COMMENT '授权联系人电话',
  `auth_contact_email` varchar(200) DEFAULT NULL COMMENT '授权联系人邮箱',
  `submitted_at` int unsigned DEFAULT NULL COMMENT '最后一次进入待核验队列的时间（unix 秒）',
  `country_code` char(2) DEFAULT NULL COMMENT '注册国家 ISO 3166-1 alpha-2；country 保留名称快照',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_buyer_user` (`user_id`),
  KEY `idx_buyers_status` (`status`),
  KEY `idx_buyers_queue` (`status`,`submitted_at`),
  KEY `idx_buyers_reg_norm` (`reg_no_type`,`reg_no_norm`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='采购方主体（F01）：身份与采购权限认证，verified 为正式发布前置。';

-- ── procurement_envelope_openings ──
CREATE TABLE `procurement_envelope_openings` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `tender_id` int unsigned NOT NULL COMMENT '标讯 procurement_tenders.id',
  `project_id` int unsigned NOT NULL COMMENT '采购需求 procurement_projects.id',
  `response_id` bigint unsigned NOT NULL COMMENT 'procurement_responses.id',
  `envelope` varchar(16) NOT NULL COMMENT '开封的信封：technical/financial',
  `opened_at` int unsigned NOT NULL COMMENT '开封时间（秒）',
  `opened_by` bigint unsigned DEFAULT NULL COMMENT '开封人 users.id；technical 批量开封时为 NULL（系统）',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_envelope_opening` (`response_id`,`envelope`),
  KEY `idx_envelope_opening_tender` (`tender_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='RFP 双信封开封时序：技术封随收标开封；商务封须技术达标后开封（防先看价再打技术分）';

-- ── procurement_evaluations ──
CREATE TABLE `procurement_evaluations` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `project_id` int unsigned NOT NULL COMMENT '采购需求 procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '绑定的需求版本',
  `tender_id` int unsigned NOT NULL COMMENT '标讯 procurement_tenders.id',
  `response_id` bigint unsigned NOT NULL COMMENT 'procurement_responses.id',
  `stage` varchar(16) NOT NULL COMMENT '评审阶段：qualification/technical/financial（推导自 method+award_method）',
  `dimension_key` varchar(64) NOT NULL COMMENT '维度键（eval_template 快照内的键）',
  `score` decimal(6,2) DEFAULT NULL COMMENT '得分（评分型判项，0~维度权重）',
  `pass_fail` varchar(8) DEFAULT NULL COMMENT 'pass/fail（合格型判项）',
  `weight` decimal(6,2) DEFAULT NULL COMMENT '维度权重快照（冗余自 eval_template，防漂移）',
  `evaluator` bigint unsigned DEFAULT NULL COMMENT '评委 users.id；NULL=采购方单人（P1b 口径）',
  `note` varchar(500) DEFAULT NULL COMMENT '打分依据/偏离说明',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `updated_at` int unsigned NOT NULL COMMENT '更新时间（秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_evaluation_dim` (`response_id`,`stage`,`dimension_key`,`evaluator`),
  KEY `idx_evaluation_project` (`project_id`,`version_no`),
  KEY `idx_evaluation_tender` (`tender_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='F18 评审打分：维度×权重发布前冻结；合格型与评分型判项并存；多评委 RBAC 留 evaluator 列';

-- ── procurement_events ──
CREATE TABLE `procurement_events` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `project_id` int unsigned NOT NULL COMMENT 'procurement_projects.id',
  `version_no` int unsigned DEFAULT NULL COMMENT '需求版本',
  `tender_id` int unsigned DEFAULT NULL COMMENT 'procurement_tenders.id',
  `response_id` bigint unsigned DEFAULT NULL COMMENT 'procurement_responses.id',
  `actor_type` varchar(16) NOT NULL COMMENT 'buyer/supplier/system/ops',
  `actor_id` bigint unsigned DEFAULT NULL COMMENT '操作者账号 id',
  `kind` varchar(32) NOT NULL COMMENT 'published/opened/response_submitted/response_withdrawn/awarded/closed',
  `payload` json DEFAULT NULL COMMENT '事件快照',
  `created_ts` int unsigned NOT NULL COMMENT '发生时间（秒）',
  PRIMARY KEY (`id`),
  KEY `idx_event_project` (`project_id`,`created_ts`),
  KEY `idx_event_kind` (`kind`,`created_ts`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='采购域审计事件（补 audit_logs 缺口）';

-- ── procurement_items ──
CREATE TABLE `procurement_items` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `project_id` int unsigned NOT NULL COMMENT '关联 procurement_projects.id',
  `lot_id` int unsigned DEFAULT NULL COMMENT '标包（NULL=未分包）',
  `line_no` int unsigned NOT NULL COMMENT '明细序号（项目内递增）',
  `name_zh` varchar(255) NOT NULL COMMENT '产品/服务名称（中文）',
  `name_en` varchar(255) DEFAULT NULL COMMENT '产品/服务名称（英文，AI 翻译）',
  `spec` text COMMENT '规格/型号/尺寸/材料/功率/技术指标',
  `quantity` decimal(20,4) NOT NULL DEFAULT '0.0000' COMMENT '采购数量',
  `qty_unit` varchar(30) NOT NULL DEFAULT '件' COMMENT '数量单位',
  `ugt_code` varchar(32) DEFAULT NULL COMMENT '品类 UGT 树码（commodity_backbone，L1-L3）',
  `attributes` json DEFAULT NULL COMMENT '关键属性（材料/技术/功能/用途）',
  `alternatives_allowed` tinyint(1) NOT NULL DEFAULT '1' COMMENT '是否允许同等/替代产品',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  PRIMARY KEY (`id`),
  KEY `idx_pitem_project` (`project_id`,`lot_id`,`line_no`),
  KEY `idx_pitem_ugt` (`ugt_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='采购明细（F03）：一项目多标包多明细，明细独立成行独立编码';

-- ── procurement_lots ──
CREATE TABLE `procurement_lots` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `project_id` int unsigned NOT NULL COMMENT '关联 procurement_projects.id',
  `lot_no` varchar(20) NOT NULL COMMENT '标包号（项目内唯一，如 LOT-01）',
  `title` varchar(255) NOT NULL COMMENT '标包名称',
  `scope_note` varchar(500) DEFAULT NULL COMMENT '投标范围说明',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `qualification_requirements` text COMMENT '标包级资质/认证要求（自由文本：强制/加分自行标注）',
  `delivery_days` int unsigned DEFAULT NULL COMMENT '标包交付天数（自下单/合同生效起）；NULL=跟随项目',
  `delivery_note` varchar(500) DEFAULT NULL COMMENT '标包交付说明（分批/安装/调试/培训等）',
  `award_method` varchar(32) DEFAULT NULL COMMENT '标包评标方式：lowest_price/lowest_evaluated/comprehensive/eligibility_filter；NULL=跟随项目',
  `award_note` varchar(500) DEFAULT NULL COMMENT '标包评标说明（权重/门槛/特殊规则）',
  `technical_requirements` text COMMENT '标包级技术标准/规格要求（自由文本）',
  `acceptance_method` text COMMENT '标包级验收方式（抽检/第三方检测/现场调试等）',
  `warranty_terms` varchar(500) DEFAULT NULL COMMENT '标包级质保/备件要求',
  `qualification_requirements_json` json DEFAULT NULL COMMENT '标包级结构化资质要求：[{code,name,custom,mandatory}]；旧文本列保留兼容',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lot_project_no` (`project_id`,`lot_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='标包：一项目可拆多标包（家具/电子白板分别采购）';

-- ── procurement_projects ──
CREATE TABLE `procurement_projects` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `reference` varchar(40) NOT NULL COMMENT '采购需求编号 OSPR-{年}-{6位id}（创建即生成）',
  `buyer_id` int unsigned NOT NULL COMMENT '关联 procurement_buyers.id',
  `version_no` int unsigned NOT NULL DEFAULT '0' COMMENT '已确认版本数（提交=确认版本+1；授权书/附件/核验均按版本绑定）',
  `status` varchar(20) NOT NULL DEFAULT 'draft' COMMENT '状态机：draft/submitted/need_info/under_review/published/closed',
  `close_reason` varchar(20) DEFAULT NULL COMMENT 'closed 细分：cancelled/withdrawn/expired',
  `title_zh` varchar(255) NOT NULL COMMENT '项目名称（中文）',
  `title_en` varchar(255) DEFAULT NULL COMMENT '项目名称（英文）',
  `background` text COMMENT '采购目的/项目背景',
  `purpose` varchar(20) NOT NULL DEFAULT 'real' COMMENT '真实采购/预算阶段/市场调研/未来计划：real/budgeting/research/future_plan',
  `internal_project_no` varchar(120) DEFAULT NULL COMMENT '采购方内部项目编号',
  `object_types` varchar(120) NOT NULL DEFAULT 'goods' COMMENT '需求对象（逗号分隔）：goods/engineering/service/solution',
  `method` varchar(16) NOT NULL DEFAULT 'rfq' COMMENT '采购方式：rfq/itb/rfp/eoi/lta（P0 仅 rfq 生效）',
  `budget_amount` decimal(20,2) DEFAULT NULL COMMENT '预算金额（元）',
  `budget_currency` varchar(10) NOT NULL DEFAULT 'CNY' COMMENT '币种',
  `budget_public` tinyint(1) NOT NULL DEFAULT '0' COMMENT '预算是否可向供应商公开',
  `delivery_country` varchar(80) DEFAULT NULL COMMENT '交付国家',
  `delivery_city` varchar(120) DEFAULT NULL COMMENT '交付城市',
  `delivery_address` varchar(500) DEFAULT NULL COMMENT '交付地点',
  `deadline_date` date DEFAULT NULL COMMENT '最晚交货/完成日期',
  `install_needs` varchar(200) DEFAULT NULL COMMENT '交付服务（逗号）：installation/commissioning/training',
  `logistics_note` text COMMENT '运输/包装/清关特殊要求',
  `incoterm` varchar(20) DEFAULT NULL COMMENT '贸易术语（EXW/FOB/CIF/DDP 等）',
  `payment_terms` varchar(500) DEFAULT NULL COMMENT '付款方式与节点',
  `guarantees` varchar(120) DEFAULT NULL COMMENT '保函要求（逗号）：bid_bond/performance_bond/warranty_deposit',
  `supplier_quals` text COMMENT '出口资质/行业认证/业绩要求',
  `quote_deadline_at` int unsigned DEFAULT NULL COMMENT '最晚收报价/投标文件时间（秒）',
  `supplier_confirm_date` date DEFAULT NULL COMMENT '预计确定供应商日期',
  `contract_date` date DEFAULT NULL COMMENT '预计签约日期',
  `compliance` json DEFAULT NULL COMMENT '合规信息（出口管制/危险品/医疗/军民两用/其他+说明）',
  `authorize_publish` tinyint(1) NOT NULL DEFAULT '0' COMMENT '授权确认：允许云境OS发布给符合条件供应商',
  `contact_disclosure` varchar(20) NOT NULL DEFAULT 'none' COMMENT '分级授权：none/org_only/org_contact/budget_all',
  `primary_ugt_code` varchar(32) DEFAULT NULL COMMENT '主品类 UGT 树码（提交时取第一条明细，匹配/检索用）',
  `requirement_verify` varchar(16) NOT NULL DEFAULT 'pending' COMMENT '需求真实性核验态（展示快照）：pending/pass/need_info/reject',
  `fund_verify` varchar(16) NOT NULL DEFAULT 'unverified' COMMENT '资金核验态（展示快照）：unverified/verified',
  `submitted_at` int unsigned DEFAULT NULL COMMENT '最近一次提交时间（秒）',
  `published_at` int unsigned DEFAULT NULL COMMENT '发布时间（秒）',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `updated_at` int unsigned NOT NULL COMMENT '更新时间（秒）',
  `notice_pk` bigint unsigned DEFAULT NULL COMMENT '搜索投影行 bid_notices.id；发布时写入，撤回/到期置 NULL',
  `usage_env` text COMMENT '产品主要用途及使用环境（F02 需求对象）',
  `incoterm_version` varchar(20) DEFAULT NULL COMMENT 'Incoterms 版本（如 2020/2010）',
  `batch_delivery` tinyint(1) NOT NULL DEFAULT '0' COMMENT '是否分批采购/分批交付（F02 数量要求）',
  `batch_note` varchar(500) DEFAULT NULL COMMENT '分批说明（批次/频次/每批数量）',
  `funding_source` varchar(40) DEFAULT NULL COMMENT '资金来源：government 政府预算 / intl_aid 国际援助 / self_funded 企业自筹 / other 其他',
  `contracting_mode` varchar(24) DEFAULT NULL COMMENT '签约模式：direct 供应商直签 / consolidated 外贸主体归集出口（NULL=待定）',
  `qty_tolerance` varchar(20) DEFAULT NULL COMMENT '溢短装（数量允差），如 ±5%；NULL=未说明',
  `cert_requirements` json DEFAULT NULL COMMENT '认证要求（F02）：[{code,name,custom,mandatory,note,requireValid}]，未收录项 custom=true 自输入',
  `delivery_country_code` char(2) DEFAULT NULL COMMENT '交付国家 ISO 3166-1 alpha-2；delivery_country 保留名称快照',
  `incoterm_place` varchar(120) DEFAULT NULL COMMENT 'Incoterms 指定地点/港口（如 Shanghai / 上海港）；与 incoterm + version 配套',
  `guarantee_config` json DEFAULT NULL COMMENT '保函/质保金要求：[{type,otherName,form,basis,value,note}]；guarantees 保留类型列表',
  `supplier_type` varchar(24) NOT NULL DEFAULT 'any' COMMENT '供应商类型：any / manufacturer_or_agent / manufacturer_only',
  `removed_ts` int unsigned DEFAULT NULL COMMENT '采购方从工作台列表移除（软隐藏）时间（秒）；NULL=正常显示',
  `allow_partial_bid` tinyint(1) NOT NULL DEFAULT '1' COMMENT '是否允许供应商只投部分标包（1=允许）',
  `max_award_lots` int unsigned DEFAULT NULL COMMENT '同一供应商最多中标包数；NULL=不限',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_project_reference` (`reference`),
  KEY `idx_proj_buyer` (`buyer_id`,`status`),
  KEY `idx_proj_status` (`status`,`published_at`),
  KEY `idx_proj_ugt` (`primary_ugt_code`),
  KEY `idx_proj_notice_pk` (`notice_pk`),
  KEY `idx_proj_method_status` (`method`,`status`,`published_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='采购需求主表';

-- ── procurement_response_files ──
CREATE TABLE `procurement_response_files` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `response_id` bigint unsigned NOT NULL COMMENT 'procurement_responses.id',
  `envelope` varchar(16) NOT NULL DEFAULT 'technical' COMMENT 'technical/financial/commercial',
  `doc_kind` varchar(32) NOT NULL DEFAULT 'attachment' COMMENT '文件类别',
  `file_key` varchar(255) NOT NULL COMMENT 'upload_files 文件名',
  `file_name` varchar(255) NOT NULL COMMENT '原始文件名',
  `file_hash` char(64) NOT NULL COMMENT 'sha256',
  `file_size` int unsigned NOT NULL DEFAULT '0' COMMENT '字节数',
  `created_ts` int unsigned NOT NULL COMMENT '上传时间（秒）',
  PRIMARY KEY (`id`),
  KEY `idx_respfile_response` (`response_id`,`envelope`),
  KEY `idx_respfile_key` (`file_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='响应附件（技术/商务分信封，为 P1 密封评审预留）';

-- ── procurement_response_items ──
CREATE TABLE `procurement_response_items` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `response_id` bigint unsigned NOT NULL COMMENT 'procurement_responses.id',
  `item_id` int unsigned DEFAULT NULL COMMENT 'procurement_items.id；标包级报价为空',
  `lot_id` int unsigned DEFAULT NULL COMMENT 'procurement_lots.id',
  `seq` smallint unsigned NOT NULL DEFAULT '0' COMMENT '行序',
  `unit_price` decimal(20,4) DEFAULT NULL COMMENT '单价',
  `quantity` decimal(20,4) DEFAULT NULL COMMENT '报价数量',
  `uom` varchar(20) DEFAULT NULL COMMENT '单位',
  `lead_time_days` smallint unsigned DEFAULT NULL COMMENT '本行交期（天）',
  `moq` decimal(20,4) DEFAULT NULL COMMENT '最小起订量',
  `brand_model` varchar(200) DEFAULT NULL COMMENT '品牌/型号',
  `compliance` json DEFAULT NULL COMMENT '强制标准符合性与偏差说明',
  `remark` varchar(500) DEFAULT NULL COMMENT '行备注',
  `created_ts` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `updated_ts` int unsigned NOT NULL COMMENT '更新时间（秒）',
  PRIMARY KEY (`id`),
  KEY `idx_respitem_response` (`response_id`,`seq`),
  KEY `idx_respitem_item` (`item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='RFQ 逐项报价（总价由服务端聚合，不落库避免漂移）';

-- ── procurement_responses ──
CREATE TABLE `procurement_responses` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `project_id` int unsigned NOT NULL COMMENT '采购需求 procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '绑定的需求版本',
  `tender_id` int unsigned NOT NULL COMMENT '标讯 procurement_tenders.id',
  `supplier_id` int unsigned NOT NULL COMMENT '供应商 supplier.id',
  `user_id` bigint unsigned NOT NULL COMMENT '提交账号 users.id',
  `method` varchar(16) NOT NULL DEFAULT 'rfq' COMMENT '方式快照',
  `status` varchar(16) NOT NULL DEFAULT 'draft' COMMENT 'draft/submitted/withdrawn/disqualified/evaluated',
  `currency` varchar(10) NOT NULL DEFAULT 'CNY' COMMENT '报价币种（整单一种）',
  `incoterm` varchar(20) DEFAULT NULL COMMENT '贸易术语（覆盖项目级）',
  `incoterm_place` varchar(120) DEFAULT NULL COMMENT '贸易术语地点',
  `validity_days` smallint unsigned DEFAULT NULL COMMENT '报价有效期（天）',
  `lead_time_days` smallint unsigned DEFAULT NULL COMMENT '整单交期（天）',
  `tax_included` tinyint(1) NOT NULL DEFAULT '0' COMMENT '报价是否含税',
  `remark` varchar(1000) DEFAULT NULL COMMENT '供应商备注/偏差说明',
  `receipt_no` varchar(32) DEFAULT NULL COMMENT '回执编号 OSRP-{年}-{6位id}',
  `receipt_hash` char(64) DEFAULT NULL COMMENT '回执哈希 sha256',
  `sealed_until` int unsigned NOT NULL COMMENT '密封截止=标讯 deadline_at',
  `submitted_ts` int unsigned DEFAULT NULL COMMENT '提交时间（秒）',
  `withdrawn_ts` int unsigned DEFAULT NULL COMMENT '撤回时间（秒）',
  `client_ip` varchar(64) DEFAULT NULL COMMENT '提交 IP',
  `user_agent` varchar(500) DEFAULT NULL COMMENT 'User-Agent',
  `created_ts` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `updated_ts` int unsigned NOT NULL COMMENT '更新时间（秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_resp_project_supplier_ver` (`project_id`,`version_no`,`supplier_id`),
  UNIQUE KEY `uq_resp_receipt_no` (`receipt_no`),
  KEY `idx_resp_project` (`project_id`,`version_no`,`status`),
  KEY `idx_resp_supplier` (`supplier_id`,`created_ts`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='RFQ 响应（一家一版一条；撤回后可重新提交同一行）';

-- ── procurement_reviews ──
CREATE TABLE `procurement_reviews` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `project_id` int unsigned NOT NULL COMMENT '关联 procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '核验的需求版本',
  `stage` varchar(20) NOT NULL COMMENT '核验环节：auto(系统自动初审)/identity(主体)/requirement(需求真实性)/feasibility(技术可招标性)/authorization(授权)/fund(资金)',
  `result` varchar(16) NOT NULL COMMENT '结论：pass/need_info/risk/reject',
  `reviewer` varchar(64) NOT NULL COMMENT '核验主体（system=规则引擎/审核员工号）',
  `evidence` json DEFAULT NULL COMMENT '核验证据（自动初审九项明细/人工核验依据）',
  `note` varchar(500) DEFAULT NULL COMMENT '说明（需补充内容/风险提示）',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `callback_id` varchar(64) DEFAULT NULL COMMENT '回调幂等键（X-Review-Request-Id 或内容指纹）；NULL=门户内部写入（自动初审）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_review_callback` (`project_id`,`version_no`,`callback_id`),
  KEY `idx_prev_project` (`project_id`,`version_no`,`stage`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='核验记录（F04/F05/F06）：四级审核留痕，AUTO-REVIEW-ID 即本表 id';

-- ── procurement_revisions ──
CREATE TABLE `procurement_revisions` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `project_id` int unsigned NOT NULL COMMENT '关联 procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '版本号（提交即确认，递增）',
  `snapshot` json NOT NULL COMMENT '版本快照（审核依据：主表+明细+附件清单的冻结态）',
  `content_hash` char(64) NOT NULL COMMENT '快照内容哈希（sha256）',
  `confirmed_by` int unsigned NOT NULL COMMENT '确认账号',
  `confirmed_at` int unsigned NOT NULL COMMENT '确认时间（秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_rev_project_version` (`project_id`,`version_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='版本快照：采购方确认最终版本（流程第3步），授权书/核验/发布均按版本绑定';

-- ── procurement_tender_configs ──
CREATE TABLE `procurement_tender_configs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `project_id` int unsigned NOT NULL COMMENT '采购需求 procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '绑定的需求版本',
  `publish_mode` varchar(16) NOT NULL DEFAULT 'public' COMMENT '发布模式：public/targeted/prequalified',
  `award_method` varchar(24) DEFAULT NULL COMMENT '评标法覆盖（空=按方式缺省映射 AWARD_METHOD_BY_METHOD）',
  `qa_deadline_at` int unsigned DEFAULT NULL COMMENT '答疑截止（秒；ITB 专用，须早于响应截止）',
  `envelope_policy` varchar(24) NOT NULL DEFAULT 'none' COMMENT '信封策略：none/tech_fin_split（RFP 双信封）',
  `eval_template` json DEFAULT NULL COMMENT '评分模板快照（维度键/权重/门槛线；发布时冻结；RFP/ITB 必填）',
  `lta_base_method` varchar(16) DEFAULT NULL COMMENT 'LTA 绑定的底层竞争方式 rfq/itb/rfp（method=lta 时必填）',
  `confirmed_by` bigint unsigned DEFAULT NULL COMMENT '采购方内容确认人 users.id（全案F15双审批之采购方侧）',
  `confirmed_at` int unsigned DEFAULT NULL COMMENT '采购方内容确认时间（秒）',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  `updated_at` int unsigned NOT NULL COMMENT '更新时间（秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tender_config_ver` (`project_id`,`version_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='发布配置草稿：按方式派生缺省，采购方可覆盖；发布时消费并冻结（P1a 零 ALTER 承载方案）';

-- ── procurement_tender_documents ──
CREATE TABLE `procurement_tender_documents` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `project_id` int unsigned NOT NULL COMMENT '采购需求 procurement_projects.id',
  `version_no` int unsigned NOT NULL DEFAULT '0' COMMENT '绑定版本（0=草稿期，发布时挂确认版本并冻结）',
  `doc_kind` varchar(32) NOT NULL COMMENT '件套类型（TENDER_DOC_KINDS 白名单；9 件套核心件见 ITB_CORE_DOC_KINDS）',
  `file_name` varchar(255) NOT NULL COMMENT '原始文件名',
  `file_key` varchar(255) NOT NULL COMMENT '存储键（attach_ 通道）',
  `file_hash` char(64) NOT NULL COMMENT 'sha256（F14 哈希留痕）',
  `file_size` int unsigned NOT NULL COMMENT '字节数',
  `visibility` varchar(16) NOT NULL DEFAULT 'public' COMMENT 'public=公告附件；respondents=仅已响应供应商',
  `published` tinyint(1) NOT NULL DEFAULT '0' COMMENT '发布冻结标记；发布后不可改，变更=重传新记录',
  `uploaded_by` bigint unsigned DEFAULT NULL COMMENT '上传人 users.id',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  PRIMARY KEY (`id`),
  KEY `idx_tender_documents_project` (`project_id`,`version_no`,`doc_kind`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='F14 招标文件包：9件套核心件齐备方可发布；哈希+上传人+版本留痕；发布后冻结';

-- ── procurement_tenders ──
CREATE TABLE `procurement_tenders` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `project_id` int unsigned NOT NULL COMMENT '关联 procurement_projects.id',
  `version_no` int unsigned NOT NULL COMMENT '发布的需求版本',
  `tender_no` varchar(40) NOT NULL COMMENT '正式发布编号（OSPT-{年}-{6位id}）',
  `publish_mode` varchar(16) NOT NULL DEFAULT 'public' COMMENT '发布方式：public/targeted/prequalified',
  `sealed` tinyint(1) NOT NULL DEFAULT '1' COMMENT '是否密封：开标前仅提交人可见',
  `award_method` varchar(24) NOT NULL DEFAULT 'lowest_price' COMMENT '评审法（P0 仅 lowest_price）',
  `status` varchar(16) NOT NULL DEFAULT 'published' COMMENT 'published/closed/cancelled',
  `published_at` int unsigned NOT NULL COMMENT '发布时间（秒）',
  `deadline_at` int unsigned DEFAULT NULL COMMENT '截标时间（秒）',
  `deadline_tz` varchar(40) NOT NULL DEFAULT 'Asia/Shanghai' COMMENT '截标时区',
  `opened_ts` int unsigned DEFAULT NULL COMMENT '开标时间（秒）；到期由定时器写入',
  `created_at` int unsigned NOT NULL COMMENT '创建时间（秒）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tender_no` (`tender_no`),
  KEY `idx_tender_project` (`project_id`,`version_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='正式发布（流程第7步）：发布即启动供应商智能匹配';

-- ── product_keyword_groups ──
CREATE TABLE `product_keyword_groups` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `name` varchar(100) NOT NULL,
  `terms` json NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_name` (`user_id`,`name`),
  KEY `idx_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='关键词组';

-- ── reco_ai_verdict ──
CREATE TABLE `reco_ai_verdict` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `supplier_id` bigint NOT NULL,
  `notice_pk` int NOT NULL,
  `verdict` enum('fit','maybe','no') NOT NULL,
  `confidence` decimal(3,2) DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `matched_products` json DEFAULT NULL,
  `unmet_requirements` json DEFAULT NULL,
  `code_issue` varchar(12) DEFAULT NULL,
  `model` varchar(64) DEFAULT NULL,
  `prompt_version` varchar(64) DEFAULT NULL,
  `checked_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pair` (`supplier_id`,`notice_pk`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── reco_batch ──
CREATE TABLE `reco_batch` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `batch_no` varchar(64) NOT NULL,
  `stage` varchar(20) NOT NULL DEFAULT 'created',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_batch_no` (`batch_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── reco_follow_up_logs ──
CREATE TABLE `reco_follow_up_logs` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `reco_item_id` bigint NOT NULL,
  `follow_type` varchar(32) NOT NULL,
  `reply_intent` varchar(32) DEFAULT NULL,
  `biz_status` varchar(32) DEFAULT NULL,
  `sales_feedback` varchar(32) DEFAULT NULL,
  `content` text,
  `next_follow_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_reco_item` (`reco_item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── reco_pair_feedback ──
CREATE TABLE `reco_pair_feedback` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `supplier_id` bigint NOT NULL,
  `notice_pk` int NOT NULL,
  `signal` enum('positive','negative') NOT NULL,
  `source` enum('reply','bounce','unsubscribe','review') NOT NULL,
  `ref_id` bigint DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pair_source` (`supplier_id`,`notice_pk`,`source`),
  KEY `idx_time` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── reco_weight_profile ──
CREATE TABLE `reco_weight_profile` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `w_commodity` decimal(5,3) NOT NULL DEFAULT '0.500',
  `w_agency` decimal(5,3) NOT NULL DEFAULT '0.150',
  `w_amount` decimal(5,3) NOT NULL DEFAULT '0.100',
  `w_geo` decimal(5,3) NOT NULL DEFAULT '0.100',
  `w_urgency` decimal(5,3) NOT NULL DEFAULT '0.150',
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户个性化推荐权重档案表。';

-- ── refresh_token ──
CREATE TABLE `refresh_token` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `user_id` bigint NOT NULL COMMENT '用户ID',
  `user_type` varchar(20) NOT NULL DEFAULT 'account' COMMENT '用户类型',
  `token_hash` varchar(255) NOT NULL COMMENT 'Token SHA-256 哈希',
  `expiry_time` datetime NOT NULL COMMENT '过期时间',
  `status` varchar(20) NOT NULL DEFAULT 'ACTIVE' COMMENT '状态：ACTIVE/USED/REVOKED/EXPIRED',
  `rotated_at` datetime DEFAULT NULL COMMENT '轮换时间',
  `successor_hash` varchar(255) DEFAULT NULL COMMENT '后继 Token 哈希',
  `revoked_reason` varchar(100) DEFAULT NULL COMMENT '撤销原因',
  `session_id` bigint unsigned DEFAULT NULL COMMENT 'auth_sessions.id（会话级撤销）',
  `create_time` datetime DEFAULT CURRENT_TIMESTAMP,
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`),
  KEY `idx_token_hash` (`token_hash`),
  KEY `idx_expiry_time` (`expiry_time`),
  KEY `idx_status` (`status`),
  KEY `idx_session` (`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台刷新令牌表';

-- ── refresh_tokens ──
CREATE TABLE `refresh_tokens` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL COMMENT '所属用户 ID（crm_users.id）；用于按用户吊销全部会话',
  `token_hash` varchar(128) NOT NULL COMMENT 'Refresh Token 的 SHA-256 哈希（不存明文，泄露不可反推）',
  `expires_at` datetime NOT NULL COMMENT '过期时间（与 JWT 有效期对齐，7 天）；到期由周期任务清理',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '签发时间（审计用）',
  PRIMARY KEY (`id`),
  KEY `idx_user_id` (`user_id`),
  KEY `idx_token_hash` (`token_hash`),
  KEY `idx_expires_at` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='前台哈希登记表';

-- ── rfq_guard ──
CREATE TABLE `rfq_guard` (
  `rfq_id` int NOT NULL COMMENT '平台RFQ在 crm_bid_notices.id 的落位（本表主键；爬虫同步不触碰本表）',
  `reference` varchar(100) NOT NULL COMMENT 'OSRFQ-{id} 唯一编号快照，供对账定位',
  `user_id` int DEFAULT NULL COMMENT '创建者 user_id 快照，对账时校验主行归属未被改写',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '登记时间',
  PRIMARY KEY (`rfq_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='平台RFQ守护登记表：记录每条RFQ预期归属，对账检出被爬虫按主键改写/消失（跨系统契约哨兵）';

-- ── schema_migrations ──
CREATE TABLE `schema_migrations` (
  `version` int unsigned NOT NULL,
  `name` varchar(120) NOT NULL,
  `applied_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── service_catalog ──
CREATE TABLE `service_catalog` (
  `service_code` varchar(64) NOT NULL COMMENT '服务稳定机器码',
  `category` enum('pro_service','advisory','api_license') NOT NULL COMMENT '服务类别：专业增值 / 顾问服务 / API 数据授权',
  `name_zh` varchar(120) NOT NULL,
  `name_en` varchar(120) NOT NULL COMMENT '官网英文名',
  `price_mode` enum('per_unit','per_time','per_year','token','project','quote','contact','free') NOT NULL COMMENT '计价形态：…/free=当前免费（必配 0.00）',
  `standard_price` decimal(10,2) DEFAULT NULL COMMENT '标准价；token/project/quote/contact 形态为 NULL（算力计费与另议不冒充价格）',
  `price_from` tinyint(1) NOT NULL DEFAULT '0' COMMENT '1=标准价是"起"价，前端展示必须带"起"字，防一口价误读',
  `currency` varchar(10) NOT NULL DEFAULT 'CNY',
  `grant_benefit_code` varchar(64) DEFAULT NULL COMMENT '成交后向额度账本充值的权益码（FK crm_benefit_catalog，须 is_consumable=1）；纯交付型为 NULL',
  `grant_quota` int DEFAULT NULL COMMENT '单次成交充值的额度数量，与 grant_benefit_code 成对出现',
  `grant_period` enum('none','monthly','yearly') NOT NULL DEFAULT 'none' COMMENT '所充额度的周期口径（年度包 12 次按年）',
  `validity_days` int DEFAULT NULL COMMENT '服务有效期/交付窗口天数；NULL=按合同约定',
  `sale_mode` enum('self','lead','contract') NOT NULL DEFAULT 'self' COMMENT '成交方式：自助下单 / 留资转化 / 合同成交（后两者不进自助支付）',
  `member_discount` enum('none','any_plan','unlimited_plus') NOT NULL DEFAULT 'none' COMMENT '会员优惠资格；具体折后价由定价服务层按档计算，本表不存折扣率',
  `deliverable_note_zh` varchar(500) DEFAULT NULL COMMENT '标准交付口径说明',
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `sort_order` int NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  `credit_to_annual_plan` tinyint(1) NOT NULL DEFAULT '0' COMMENT '1=该服务成交单可在购买年付套餐时全额抵扣本单金额（文档「升级年包可全额抵扣」）；核销锚点=crm_payment_orders.original_order_no 记本服务单号，一张服务单只核销一次',
  PRIMARY KEY (`service_code`),
  KEY `idx_cat_sort` (`category`,`is_active`,`sort_order`),
  KEY `fk_svc_grant_benefit` (`grant_benefit_code`),
  CONSTRAINT `fk_svc_grant_benefit` FOREIGN KEY (`grant_benefit_code`) REFERENCES `benefit_catalog` (`benefit_code`),
  CONSTRAINT `chk_grant_pair` CHECK (((`grant_benefit_code` is null) = (`grant_quota` is null))),
  CONSTRAINT `chk_grant_period` CHECK (((`grant_benefit_code` is null) or (`grant_period` <> _utf8mb4'none'))),
  CONSTRAINT `chk_price_by_mode` CHECK (((`price_mode` in (_utf8mb4'token',_utf8mb4'project',_utf8mb4'quote',_utf8mb4'contact')) or ((`standard_price` is not null) and (`standard_price` >= 0)))),
  CONSTRAINT `chk_price_from` CHECK (((`price_from` = 0) or (`standard_price` is not null)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='增值服务目录表：非订阅制服务（按次/按项目/按合同购买）的品名、计价形态、标准价与成交后额度充值规则';

-- ── service_orders ──
CREATE TABLE `service_orders` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `order_no` varchar(80) NOT NULL COMMENT '对外业务订单号，与支付域对账的唯一锚点',
  `user_id` bigint unsigned NOT NULL COMMENT '下单账号',
  `service_code` varchar(64) NOT NULL COMMENT 'FK crm_service_catalog：买了哪个服务',
  `quantity` int NOT NULL DEFAULT '1' COMMENT '购买数量（按件/按次；按年包恒 1）',
  `unit_price_snapshot` decimal(10,2) DEFAULT NULL COMMENT '成交单价快照；quote/contact 形态成交前为 NULL（表达流程阶段而非语义含糊）',
  `amount_total` decimal(10,2) NOT NULL COMMENT '订单总额 = 单价 × 数量，由服务层计算写入',
  `currency` varchar(10) NOT NULL DEFAULT 'CNY',
  `status` varchar(20) NOT NULL COMMENT '订单状态；故意用 VARCHAR+CHECK 而非 ENUM：NOT NULL ENUM 无 DEFAULT 时 MySQL 隐式取首个枚举值，会静默把漏传当成合法状态',
  `sale_mode_snapshot` varchar(20) NOT NULL COMMENT '下单时目录销售形态快照（同上，不用 ENUM，强制显式传入）',
  `granted_subscription_id` bigint unsigned DEFAULT NULL COMMENT '额度充值落点订阅（软链不建外键，跨写入域解耦）；仅 paid 状态可挂',
  `contract_ref` varchar(120) DEFAULT NULL COMMENT '合同编号：价格文档"以合同为准"（成功费、专项报价、授权范围）的回查锚点',
  `paid_at` datetime DEFAULT NULL COMMENT '支付或成交时间',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  KEY `idx_user_status` (`user_id`,`status`,`created_at`),
  KEY `idx_service` (`service_code`,`status`),
  CONSTRAINT `fk_ord_service__p3` FOREIGN KEY (`service_code`) REFERENCES `service_catalog` (`service_code`),
  CONSTRAINT `service_orders_chk_1` CHECK (((`granted_subscription_id` is null) or (`status` = _utf8mb4'paid'))),
  CONSTRAINT `service_orders_chk_2` CHECK ((`quantity` > 0)),
  CONSTRAINT `service_orders_chk_3` CHECK ((`sale_mode_snapshot` in (_utf8mb4'self',_utf8mb4'lead',_utf8mb4'contract'))),
  CONSTRAINT `service_orders_chk_4` CHECK ((`status` in (_utf8mb4'lead',_utf8mb4'pending',_utf8mb4'paid',_utf8mb4'cancelled',_utf8mb4'refunded')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='服务订购订单表：增值服务的下单与成交事实（数量、单价快照、状态机、合同编号、额度充值落点）；订阅类购买不走本表';

-- ── supplier ──
CREATE TABLE `supplier` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `company` varchar(200) NOT NULL DEFAULT '' COMMENT '公司名称',
  `country` varchar(100) DEFAULT NULL COMMENT '国家/地区（可空；编辑表单空串即清空，服务层归一 NULL）',
  `country_code` varchar(5) DEFAULT '' COMMENT '国家ISO代码',
  `region_code` varchar(6) DEFAULT NULL COMMENT 'GB/T 2260 六位码（最深已知层级：省 XX0000 / 市 XXYY00 / 区县 XXYYZZ）',
  `contact` varchar(100) NOT NULL DEFAULT '' COMMENT '联系人',
  `position` varchar(100) DEFAULT '' COMMENT '职位',
  `phone` varchar(60) NOT NULL DEFAULT '' COMMENT '联系电话',
  `email` varchar(150) NOT NULL DEFAULT '' COMMENT '邮箱',
  `address` varchar(500) DEFAULT '' COMMENT '地址',
  `website` varchar(255) DEFAULT NULL COMMENT '官网',
  `industry_code` varchar(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL COMMENT '主行业码 UGT-I-*（V3 直标）',
  `certification` varchar(500) DEFAULT NULL,
  `products` varchar(500) DEFAULT '' COMMENT '主营产品',
  `addtime` int NOT NULL DEFAULT '0' COMMENT '添加时间戳',
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最近更新时间（任意行更新自动刷新）',
  `legal_rep` varchar(50) DEFAULT NULL,
  `established_at` date DEFAULT NULL COMMENT '成立日期',
  `registered_capital` decimal(16,2) DEFAULT NULL COMMENT '注册资本',
  `currency` char(3) CHARACTER SET ascii COLLATE ascii_general_ci DEFAULT NULL COMMENT '注册资本币种，ISO 4217 三位代码（CNY/USD/HKD…）',
  `credit_code` varchar(64) DEFAULT NULL,
  `credit_code_type` varchar(24) NOT NULL DEFAULT 'uscc' COMMENT '注册标识类型（uscc/hk_br/hk_cr/overseas_reg/tax_id/other）',
  `credit_code_norm` varchar(64) DEFAULT NULL COMMENT '注册标识归一号码（去分隔符转大写，仅查重用）',
  `verify_status` varchar(20) NOT NULL DEFAULT 'unverified' COMMENT 'unverified=未认证/done=已认证（2026-11 两态；认证只由认领通过写入）',
  `info_review_status` varchar(20) NOT NULL DEFAULT 'unreviewed' COMMENT 'unreviewed=未审核/reviewed=已审核（信息完整度/真实性人工审核；门户展示门槛）',
  `license_url` varchar(500) DEFAULT NULL COMMENT '营业执照图片URL',
  `certification_tags` json DEFAULT NULL COMMENT '认证规范标签数组：certification 文本解析派生，如 ["ISO9001","CE"]',
  `certification_meta` json DEFAULT NULL COMMENT '证书有效期等元数据：{code:{validUntil,noExpiry}}',
  `commodity_code_count` int unsigned NOT NULL DEFAULT '0' COMMENT '品目码去重条数（supplier_backbone_interests 由触发器维护）',
  `data_quality_score` decimal(5,2) GENERATED ALWAYS AS (round(((((((((((((((((((case when ((`industry_code` is not null) and (trim(`industry_code`) <> _utf8mb4'')) then 10 else 0 end) + (case when ((`products` is not null) and (trim(`products`) <> _utf8mb4'')) then 7 else 0 end)) + (case when (`commodity_code_count` = 0) then 0 when (`commodity_code_count` <= 2) then 6 when (`commodity_code_count` <= 5) then 11 else 15 end)) + (case when (coalesce(json_length(`certification_tags`),0) = 0) then 0 when (json_length(`certification_tags`) <= 2) then 5 when (json_length(`certification_tags`) <= 5) then 9 else 13 end)) + (case when ((`contact` is not null) and (trim(`contact`) <> _utf8mb4'')) then 6 else 0 end)) + (case when ((`phone` is not null) and (trim(`phone`) <> _utf8mb4'')) then 6 else 0 end)) + (case when ((`email` is not null) and (trim(`email`) <> _utf8mb4'')) then 6 else 0 end)) + (case when ((`position` is not null) and (trim(`position`) <> _utf8mb4'')) then 3 else 0 end)) + (case when ((`website` is not null) and (trim(`website`) <> _utf8mb4'')) then 4 else 0 end)) + (case when ((`credit_code` is not null) and (trim(`credit_code`) <> _utf8mb4'')) then 8 else 0 end)) + (case when ((`legal_rep` is not null) and (trim(`legal_rep`) <> _utf8mb4'')) then 4 else 0 end)) + (case when (`established_at` is not null) then 3 else 0 end)) + (case when (`registered_capital` is not null) then 3 else 0 end)) + (case when ((`license_url` is not null) and (trim(`license_url`) <> _utf8mb4'')) then 2 else 0 end)) + (case when ((`country` is not null) and (trim(`country`) <> _utf8mb4'')) then 1 else 0 end)) + (case when ((`region_code` is not null) and (trim(`region_code`) <> _utf8mb4'')) then 2 else 0 end)) + (case when ((`region_code` is not null) and (trim(`region_code`) <> _utf8mb4'')) then 2 else 0 end)) + (case when ((`address` is not null) and (trim(`address`) <> _utf8mb4'')) then 5 else 0 end)),1)) STORED COMMENT '资料完整度(0-100，STORED 生成列)：可搜索匹配45=行业10+产品7+品目码(0/1-2/3-5/6+→0/6/11/15，取 commodity_code_count 触发器维护)+资质(0/1-2/3-5/6+→0/5/9/13)；可触达25=联系人6+电话6+邮箱6+职位3+官网4；可信信息20=信用代码8+法人4+成立日期3+注册资本3+执照2；地域10=国家1+地区4+地址5',
  PRIMARY KEY (`id`),
  KEY `idx_verify_status` (`verify_status`,`id`),
  KEY `idx_credit_code` (`credit_code`),
  KEY `idx_company` (`company`(64)),
  KEY `idx_supplier_country` (`country`),
  KEY `idx_supplier_company` (`company`),
  KEY `idx_supplier_info_review` (`info_review_status`),
  KEY `idx_supplier_credit_norm` (`credit_code_type`,`credit_code_norm`),
  KEY `idx_supplier_region` (`region_code`),
  KEY `idx_supplier_industry_code` (`industry_code`),
  FULLTEXT KEY `ft_supplier_products` (`products`) /*!50100 WITH PARSER `ngram` */ 
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商管理';

-- ── supplier_backbone_interests ──
CREATE TABLE `supplier_backbone_interests` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `supplier_table` varchar(32) NOT NULL DEFAULT 'supplier',
  `supplier_id` bigint unsigned NOT NULL DEFAULT '0' COMMENT '供应商ID，对应供应商表ID',
  `code_id` bigint unsigned NOT NULL DEFAULT '0' COMMENT '旧字典ID，暂未绑定字典时为0',
  `code` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL DEFAULT '' COMMENT '品目编码（现为 UGT 节点码）',
  `name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL DEFAULT '' COMMENT '品目名称或描述',
  `level` tinyint unsigned NOT NULL DEFAULT '0' COMMENT '品目层级：1大类/2二级/3三级/4四级/5五级',
  `level1_id` varchar(32) NOT NULL DEFAULT '' COMMENT '一级分类编码前缀，通常为前2位',
  `level2_id` varchar(32) NOT NULL DEFAULT '' COMMENT '二级分类编码前缀，通常为前4位',
  `level3_id` varchar(32) NOT NULL DEFAULT '' COMMENT '三级分类编码前缀，通常为前6位',
  `level4_id` varchar(32) NOT NULL DEFAULT '' COMMENT '四级分类编码前缀，通常为前8位',
  `level5_id` varchar(32) NOT NULL DEFAULT '' COMMENT '五级分类编码前缀，若存在通常为前10位',
  `source` varchar(32) NOT NULL DEFAULT '' COMMENT '兴趣来源：register_level1/manual_filter/unlock_order/express_interest/ai_inferred等',
  `weight` decimal(10,2) NOT NULL DEFAULT '1.00' COMMENT '兴趣权重，推荐排序时使用',
  `confidence` decimal(5,2) NOT NULL DEFAULT '0.00',
  `evidence` varchar(500) DEFAULT NULL,
  `path_text` varchar(1000) DEFAULT NULL,
  `keyword_hits` varchar(500) DEFAULT NULL,
  `is_primary` tinyint(1) NOT NULL DEFAULT '0',
  `created_at` datetime DEFAULT NULL COMMENT '创建时间',
  `updated_at` datetime DEFAULT NULL COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_supplier_code_source` (`supplier_id`,`code`,`source`),
  KEY `idx_supplier` (`supplier_id`),
  KEY `idx_code` (`code`),
  KEY `idx_source` (`source`),
  KEY `idx_level1` (`level1_id`),
  KEY `idx_level2` (`level2_id`),
  KEY `idx_level3` (`level3_id`),
  KEY `idx_supplier_table_id` (`supplier_table`,`supplier_id`),
  KEY `idx_supplier_l5_fast` (`supplier_table`,`level5_id`,`supplier_id`),
  KEY `idx_supplier_l4_fast` (`supplier_table`,`level4_id`,`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商品目兴趣画像表';

-- ── supplier_belt_rel ──
CREATE TABLE `supplier_belt_rel` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `supplier_id` bigint unsigned NOT NULL COMMENT '供应商 id（supplier.id）',
  `belt_id` bigint unsigned NOT NULL COMMENT '产业带 id（industry_belt.id）',
  `source` varchar(20) NOT NULL DEFAULT 'manual' COMMENT 'manual|import',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_supplier_belt` (`supplier_id`,`belt_id`),
  KEY `idx_belt_supplier` (`belt_id`,`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商×产业带归属关系';

-- ── supplier_certifications ──
CREATE TABLE `supplier_certifications` (
  `id` int NOT NULL AUTO_INCREMENT,
  `code` varchar(40) NOT NULL COMMENT '认证编码（唯一键，如 ISO9001 / CE / FCC），机器归一与匹配的锚点',
  `name` varchar(200) NOT NULL COMMENT '认证名称',
  `category` varchar(20) NOT NULL COMMENT '性质：management 管理体系 / industry 行业特定 / market_access 市场准入 / product_safety 产品安全 / esg 社会责任',
  `scope` varchar(100) NOT NULL COMMENT '适用范围：global 或地区/国家码（EU/UK/EAEU/GCC/AU/NZ/US/JP/KR/SA/IN/CA/BR/TH/ID/NG）',
  `product_scopes` json DEFAULT NULL COMMENT 'V3 适用产品/行业桶（数组：all/eee/machinery/medical/…；NULL=未分类，判定时不参与比对）',
  `aliases` json NOT NULL COMMENT '别名数组：标准写法变体、中文简称、历史名称快照（用于归一匹配与历史数据回查）',
  `is_certificate` tinyint(1) NOT NULL DEFAULT '1' COMMENT '1=证书（进企业证书下拉）；0=非证书类市场要求（EPD/I-REC 等）',
  `requirement_kind` enum('legal','scoring','voluntary') DEFAULT NULL COMMENT '市场准入性质：法定/评分/自愿；NULL=非要求项',
  `requirement_evidence` varchar(500) DEFAULT NULL,
  `requirement_remediation` varchar(500) DEFAULT NULL,
  `requirement_lead_days` int DEFAULT NULL,
  `requirement_source` varchar(200) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT '1' COMMENT '是否启用',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_cert_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商认证证书字典表';

-- ── supplier_claims ──
CREATE TABLE `supplier_claims` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL COMMENT '申请账号 crm_users.id；补录未填邮箱时 NULL',
  `supplier_id` bigint unsigned DEFAULT NULL COMMENT '匹配/审核选定的库内供应商 supplier.id',
  `contact_name` varchar(100) DEFAULT NULL,
  `contact_phone` varchar(80) DEFAULT NULL,
  `status` varchar(30) NOT NULL DEFAULT 'pending' COMMENT 'pending/approved/rejected/expired',
  `reject_reason` varchar(500) DEFAULT NULL COMMENT '驳回原因',
  `expires_at` datetime DEFAULT NULL COMMENT '临时绑定到期时间（7天），仅 pending 有意义',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_supplier` (`user_id`,`supplier_id`),
  KEY `idx_supplier_status` (`supplier_id`,`status`),
  KEY `idx_status_expires` (`status`,`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商认领表。';

-- ── supplier_code_audit ──
CREATE TABLE `supplier_code_audit` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `supplier_id` bigint unsigned NOT NULL,
  `code_kind` varchar(16) NOT NULL,
  `old_code` varchar(255) DEFAULT NULL,
  `new_code` varchar(255) DEFAULT NULL,
  `source` varchar(32) NOT NULL,
  `evidence_url` varchar(500) DEFAULT NULL,
  `confidence` tinyint unsigned DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'verified',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_sup` (`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商行业码/品目码修正审计';

-- ── supplier_diagnosis ──
CREATE TABLE `supplier_diagnosis` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL COMMENT '提交人（登录态写入，不允许为空；V3 维持强制登录）',
  `supplier_id` bigint unsigned NOT NULL COMMENT '诊断主体（supplier.id，uk_supplier 一司一份）',
  `company_name` varchar(255) NOT NULL COMMENT '主体名称快照（仅用于历史可读，不参与评分与编辑）',
  `english_evidence_level` varchar(40) NOT NULL COMMENT 'D2 可即时提供的英文投标资料程度',
  `english_meeting_capability` varchar(40) NOT NULL COMMENT 'D2 英文供应商答疑会与视频澄清会能力',
  `compliance_governance` varchar(40) NOT NULL COMMENT 'D5 合规专岗与整改机制',
  `technical_response` varchar(40) NOT NULL COMMENT 'D6 按标书逐条技术响应与证明能力',
  `cost_pricing` varchar(40) NOT NULL COMMENT 'D7 报价成本核算方式',
  `team_discipline` varchar(40) NOT NULL COMMENT 'D10 投标团队人数与台账纪律',
  `target_markets` varchar(255) NOT NULL DEFAULT '' COMMENT 'V3 目标市场（scope 码逗号分隔：EU/US/SA/…，与 supplier_certifications.scope 同码；空=未填，资质分级输出待补充）',
  `qual_grade` varchar(2) DEFAULT NULL COMMENT 'V3 资质分级快照（A 可立即入驻 / B 补1-2项 / C 需系统建设；NULL=未分级）',
  `qual_breakdown` json DEFAULT NULL COMMENT 'V3 资质比对明细（应备清单+来源/已持/缺失/目标市场）',
  `qual_scored_at` datetime DEFAULT NULL COMMENT 'V3 资质分级快照时间',
  `schema_version` tinyint unsigned NOT NULL DEFAULT '3' COMMENT '口径代次（3=V3 统一评分；历史代次不互比不重算）',
  `score_total` decimal(4,1) DEFAULT NULL COMMENT '评分快照总分（满分100，投标能力线）',
  `score_grade` varchar(2) DEFAULT NULL COMMENT '评分快照等级 A/B/C（投标能力线）',
  `score_breakdown` json DEFAULT NULL COMMENT '10 维度得分明细快照（含依据与人工补充标记）',
  `scored_at` datetime DEFAULT NULL COMMENT '快照生成时间',
  `ip` varchar(64) DEFAULT NULL COMMENT '提交IP（审计留痕）',
  `submitted_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '最近一次提交时间',
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  `report_ai` json DEFAULT NULL COMMENT '历史遗留列（本仓已无引用）；换表原样保留，退役另立迁移',
  `export_entity` varchar(40) NOT NULL DEFAULT '' COMMENT 'D1 出口主体资质（V3 新增：经营权/海关备案/外汇/退税）',
  `local_presence` varchar(40) NOT NULL DEFAULT '' COMMENT '资格事实：目标市场的本地实体/代理/服务点',
  `technical_differentiation` varchar(40) NOT NULL DEFAULT '' COMMENT '技术差异化（专利/专有工艺/同类案例）',
  `delivery_model` varchar(40) NOT NULL DEFAULT '' COMMENT '交付模式（自营/代理/合资/分包）',
  `project_control` varchar(40) NOT NULL DEFAULT '' COMMENT '项目进度质量风险控制',
  `target_channels` varchar(255) NOT NULL DEFAULT '' COMMENT 'V3 A2 国际采购渠道（逗号分隔多选）',
  `finance_credit` varchar(80) NOT NULL DEFAULT '' COMMENT 'V3 A3 财务与资信',
  `standard_adaptation` varchar(80) NOT NULL DEFAULT '' COMMENT 'V3 B1 目标市场标准适配',
  `supply_assurance` varchar(255) NOT NULL DEFAULT '' COMMENT 'V3 B2 供应链与履约保障（逗号分隔多选）',
  `quality_system` varchar(80) NOT NULL DEFAULT '' COMMENT 'V3 B3 质量体系与检验',
  `hse_record` varchar(80) NOT NULL DEFAULT '' COMMENT 'V3 B3 HSE 与事故记录',
  `service_sla` varchar(80) NOT NULL DEFAULT '' COMMENT 'V3 B4 售后 SLA 与备件',
  `warranty_terms` varchar(80) NOT NULL DEFAULT '' COMMENT 'V3 B4 质保与性能保证',
  `trade_terms` varchar(255) NOT NULL DEFAULT '' COMMENT 'V3 B5 贸易条款与结算（逗号分隔多选）',
  `international_visibility` varchar(255) NOT NULL DEFAULT '' COMMENT 'V3 C3 国际供应商目录可见度（逗号分隔多选）',
  `checklist_state` json DEFAULT NULL COMMENT 'V3 执行清单勾选状态（非作答字段，后台报告清单读写需要）',
  `overseas_record` varchar(80) NOT NULL DEFAULT '' COMMENT 'V3 C4-1 海外同类项目业绩（无/仅国内/有海外）',
  `record_evidence` varchar(80) NOT NULL DEFAULT '' COMMENT 'V3 C4-2 可提供证明（无/仅合同/合同+验收/+业主可回访）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_supplier` (`supplier_id`),
  KEY `idx_score` (`score_total`),
  KEY `idx_submitted` (`submitted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商资质诊断';

-- ── supplier_diagnosis_guide_event ──
CREATE TABLE `supplier_diagnosis_guide_event` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `user_id` int NOT NULL COMMENT '用户（users.id）',
  `supplier_id` int DEFAULT NULL COMMENT '绑定主体（supplier.id，可空）',
  `event` varchar(20) NOT NULL COMMENT '事件：impression/click/dismiss',
  `path` varchar(200) DEFAULT NULL COMMENT '触发页面路径（不含查询串）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '事件时间',
  PRIMARY KEY (`id`),
  KEY `idx_guide_event_created` (`created_at`),
  KEY `idx_guide_event_type` (`event`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='诊断引导卡事件埋点';

-- ── supplier_diagnosis_submit_log ──
CREATE TABLE `supplier_diagnosis_submit_log` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `user_id` int NOT NULL COMMENT '提交用户（users.id）',
  `supplier_id` int DEFAULT NULL COMMENT '命中的供应商主键（未确定时为空）',
  `company_name` varchar(255) DEFAULT NULL COMMENT '用户填写的公司名（仅用于定位，不存答案）',
  `result` varchar(20) NOT NULL COMMENT '提交结果：success/rejected/error',
  `error_code` varchar(20) DEFAULT NULL COMMENT '失败错误码（如 40001/40060/403）',
  `reason` varchar(100) DEFAULT NULL COMMENT '失败原因：bad_json/entity_not_found/write_gate/...',
  `score_total` decimal(5,1) DEFAULT NULL COMMENT '成功时的总分（0-100）',
  `client_ip` varchar(64) DEFAULT NULL COMMENT '提交 IP（反滥用审计，可空）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '记录时间',
  PRIMARY KEY (`id`),
  KEY `idx_diag_submit_created` (`created_at`),
  KEY `idx_diag_submit_result` (`result`,`error_code`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商诊断提交结果埋点';

-- ── supplier_industry_rel ──
CREATE TABLE `supplier_industry_rel` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `supplier_id` bigint unsigned NOT NULL,
  `industry_code` varchar(40) NOT NULL,
  `source` varchar(20) NOT NULL DEFAULT 'ai-calibration' COMMENT 'layer1|ai-calibration|review',
  `confidence` decimal(4,3) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_sup_code` (`supplier_id`,`industry_code`),
  KEY `idx_code` (`industry_code`),
  KEY `idx_sup` (`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商×行业面标签关系';

-- ── supplier_inquiry ──
CREATE TABLE `supplier_inquiry` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '主键',
  `supplier_id` int NOT NULL COMMENT '供应商主键（supplier.id）',
  `user_id` int NOT NULL COMMENT '提交用户（users.id）',
  `contact_name` varchar(100) DEFAULT NULL COMMENT '联系人姓名（用户填写，可空）',
  `contact_phone` varchar(50) DEFAULT NULL COMMENT '联系电话（用户填写，可空）',
  `contact_email` varchar(200) DEFAULT NULL COMMENT '联系邮箱（用户填写，可空）',
  `demand` text NOT NULL COMMENT '采购需求描述',
  `quantity` varchar(100) DEFAULT NULL COMMENT '预计数量/规模（自由文本，可空）',
  `locale` varchar(10) NOT NULL DEFAULT 'zh' COMMENT '提交语言（zh/en/...）',
  `status` varchar(20) NOT NULL DEFAULT 'new' COMMENT '处理状态：new/contacted/closed/spam',
  `source` varchar(30) NOT NULL DEFAULT 'supplier_profile' COMMENT '来源页面标识',
  `client_ip` varchar(64) DEFAULT NULL COMMENT '提交 IP（反滥用审计，可空）',
  `user_agent` varchar(500) DEFAULT NULL COMMENT 'User-Agent（反滥用审计，可空）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '提交时间',
  PRIMARY KEY (`id`),
  KEY `idx_inquiry_supplier` (`supplier_id`,`created_at`),
  KEY `idx_inquiry_user` (`user_id`,`created_at`),
  KEY `idx_inquiry_status` (`status`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='供应商询盘线索';

-- ── sync_watermark ──
CREATE TABLE `sync_watermark` (
  `table_name` varchar(64) NOT NULL,
  `id_wm` bigint unsigned NOT NULL DEFAULT '0',
  `time_wm` varchar(32) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`table_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── sys_audit_items ──
CREATE TABLE `sys_audit_items` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `audit_id` bigint unsigned NOT NULL COMMENT 'sys_audit_logs.id',
  `table_name` varchar(64) NOT NULL,
  `row_id` varchar(100) NOT NULL,
  `op` varchar(16) NOT NULL COMMENT 'INSERT/UPDATE/DELETE',
  `before_row` json DEFAULT NULL,
  `after_row` json DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audit` (`audit_id`),
  KEY `idx_row` (`table_name`,`row_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='审计行级明细';

-- ── sys_audit_logs ──
CREATE TABLE `sys_audit_logs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `operator_id` bigint unsigned NOT NULL COMMENT '操作人ID',
  `operator_kind` varchar(16) NOT NULL DEFAULT 'USER' COMMENT '操作主体类型 USER/SYSTEM/ANON',
  `operator_name` varchar(100) NOT NULL COMMENT '操作人姓名',
  `ip` varchar(45) NOT NULL COMMENT '客户端IP',
  `action_type` varchar(50) NOT NULL COMMENT '操作类型',
  `resource_type` varchar(50) NOT NULL COMMENT '资源类型',
  `resource_id` varchar(100) NOT NULL COMMENT '资源ID',
  `resource_name` varchar(300) DEFAULT NULL COMMENT '资源名称',
  `before_data` json DEFAULT NULL COMMENT '修改前数据（脱敏）',
  `after_data` json DEFAULT NULL COMMENT '修改后数据（脱敏）',
  `response_data` json DEFAULT NULL COMMENT '操作结果（接口响应data，脱敏截断）',
  `remark` text COMMENT '备注',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '操作时间',
  `request_id` varchar(128) DEFAULT NULL COMMENT '请求追踪标识',
  PRIMARY KEY (`id`),
  KEY `idx_operator` (`operator_id`),
  KEY `idx_resource` (`resource_type`,`resource_id`),
  KEY `idx_created` (`created_at`),
  KEY `idx_request_id` (`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='审计日志表';

-- ── sys_menu ──
CREATE TABLE `sys_menu` (
  `menu_id` int unsigned NOT NULL AUTO_INCREMENT,
  `menu_key` varchar(60) NOT NULL COMMENT '唯一键：M/C=路由name，F=权限码',
  `menu_name` varchar(60) NOT NULL,
  `parent_id` int unsigned NOT NULL DEFAULT '0',
  `menu_type` char(1) NOT NULL COMMENT 'M目录 C菜单 F按钮',
  `perms` varchar(100) DEFAULT NULL COMMENT '按钮权限码',
  `order_num` int NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `visible` tinyint NOT NULL DEFAULT '1' COMMENT '是否可见',
  `status` tinyint NOT NULL DEFAULT '1' COMMENT '状态',
  `deleted` tinyint NOT NULL DEFAULT '0' COMMENT '逻辑删除',
  `update_time` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  `path` varchar(255) DEFAULT NULL COMMENT 'è·¯ç”±è·¯å¾„',
  `component` varchar(255) DEFAULT NULL COMMENT 'ç»„ä»¶è·¯å¾„',
  `icon` varchar(50) DEFAULT NULL COMMENT 'å›¾æ ‡',
  `remark` varchar(200) DEFAULT NULL COMMENT 'å¤‡æ³¨',
  PRIMARY KEY (`menu_id`),
  UNIQUE KEY `menu_key` (`menu_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── sys_migration ──
CREATE TABLE `sys_migration` (
  `name` varchar(60) NOT NULL,
  `applied_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── system ──
CREATE TABLE `system` (
  `id` int unsigned NOT NULL,
  `name` char(36) NOT NULL DEFAULT '' COMMENT '网站名称',
  `domain` varchar(36) NOT NULL DEFAULT '' COMMENT '网址',
  `title` varchar(200) NOT NULL COMMENT '标题',
  `key` varchar(200) NOT NULL COMMENT '关键字',
  `des` varchar(200) NOT NULL COMMENT '描述',
  `bah` varchar(50) DEFAULT NULL COMMENT '备案号',
  `copyright` varchar(30) DEFAULT NULL COMMENT 'copyright',
  `ads` varchar(120) DEFAULT NULL COMMENT '公司地址',
  `tel` varchar(15) DEFAULT NULL COMMENT '公司电话',
  `email` varchar(50) DEFAULT NULL COMMENT '公司邮箱',
  `logo` varchar(120) DEFAULT NULL COMMENT 'logo',
  `mobile` varchar(10) DEFAULT 'open' COMMENT '是否开启手机端 open 开启 close 关闭',
  `code` varchar(10) DEFAULT 'close' COMMENT '是否开启验证码',
  `custlimit` int DEFAULT NULL COMMENT '客户获取数量最大值',
  `autoday` int DEFAULT NULL COMMENT '自动转入公海时间设置天',
  `maxgetnum` int DEFAULT NULL COMMENT '员工月抢客户次数上限',
  `ai_config` json DEFAULT NULL COMMENT 'AI配置JSON数据',
  PRIMARY KEY (`id`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci ROW_FORMAT=DYNAMIC COMMENT='备案号';

-- ── system_configs ──
CREATE TABLE `system_configs` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `config_group` varchar(40) NOT NULL DEFAULT 'system',
  `config_key` varchar(100) NOT NULL,
  `config_value` text,
  `description` varchar(200) DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_group_key` (`config_group`,`config_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='后台配置表';

-- ── taxonomy_intake ──
CREATE TABLE `taxonomy_intake` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `source_table` varchar(64) NOT NULL COMMENT '来源表',
  `source_pk` varchar(40) NOT NULL COMMENT '来源表主键',
  `notice_id` varchar(64) DEFAULT NULL,
  `code` varchar(20) NOT NULL COMMENT '未通过校验的品目码',
  `reason` varchar(200) NOT NULL COMMENT '拦截原因',
  `payload` json DEFAULT NULL COMMENT '原始行',
  `status` varchar(20) NOT NULL DEFAULT 'pending' COMMENT 'pending|resolved|discarded',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_src` (`source_table`,`source_pk`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='分类吸收队列(野码隔离)';

-- ── training_courses ──
CREATE TABLE `training_courses` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `name_zh` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL,
  `name_en` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci DEFAULT NULL,
  `description_zh` text CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci,
  `description_en` text CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci,
  `unit_price` decimal(10,2) NOT NULL,
  `currency` varchar(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL DEFAULT 'CNY',
  `includes` json DEFAULT NULL,
  `status` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL DEFAULT 'active',
  `sort_order` int NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_training_courses_status` (`status`,`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── training_download_stats ──
CREATE TABLE `training_download_stats` (
  `material_id` varchar(60) NOT NULL,
  `file_name` varchar(120) NOT NULL DEFAULT '',
  `download_count` int NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`material_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='资料下载次数统计';

-- ── training_enrollments ──
CREATE TABLE `training_enrollments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL COMMENT '报名账号 users.id（报名先于订单发生，必须独立可查）',
  `order_id` bigint unsigned DEFAULT NULL COMMENT '关联 orders.id；NULL=尚未成单的报名线索',
  `schedule_id` int unsigned DEFAULT NULL COMMENT '参训期次 training_schedules.id',
  `participant_no` int unsigned NOT NULL DEFAULT '1' COMMENT '同批报名内序号（1-based，用于排序）',
  `full_name` varchar(100) NOT NULL COMMENT '参训学员姓名',
  `gender` varchar(20) DEFAULT NULL COMMENT '性别（male/female/other）',
  `phone` varchar(50) NOT NULL COMMENT '学员手机号',
  `position` varchar(100) DEFAULT NULL COMMENT '职位',
  `email` varchar(190) DEFAULT NULL COMMENT '学员邮箱：开课通知与证书发放',
  `invoice_email` varchar(190) DEFAULT NULL COMMENT '发票/开课通知邮箱（企业区填写，逐行快照）',
  `company_name` varchar(255) NOT NULL COMMENT '企业名称快照',
  `main_product` varchar(255) DEFAULT NULL COMMENT '主营产品',
  `export_experience` varchar(255) DEFAULT NULL COMMENT '出口贸易经验',
  `certification` text COMMENT '持有资质证书：字典名称快照，换行分隔',
  `remark` text COMMENT '备注',
  `ip` varchar(45) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_te_order` (`order_id`,`participant_no`),
  KEY `idx_te_user` (`user_id`,`created_at`),
  KEY `idx_te_schedule` (`schedule_id`),
  KEY `idx_te_phone` (`phone`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='研修班报名';

-- ── training_schedules ──
CREATE TABLE `training_schedules` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `course_id` int unsigned NOT NULL,
  `period_number` int NOT NULL,
  `start_date` date NOT NULL,
  `city` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL DEFAULT '杭州',
  `format` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL DEFAULT '线下',
  `status` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NOT NULL DEFAULT 'coming_soon',
  `capacity` int DEFAULT NULL,
  `enrolled_count` int NOT NULL DEFAULT '0',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_training_schedules_course` (`course_id`,`start_date`),
  CONSTRAINT `fk_training_schedules_course` FOREIGN KEY (`course_id`) REFERENCES `training_courses` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='研修班课程规划';

-- ── ugt_change_log ──
CREATE TABLE `ugt_change_log` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `version_id` int unsigned NOT NULL,
  `code` varchar(16) NOT NULL,
  `change_type` varchar(16) NOT NULL COMMENT 'rename/add/disable/merge/mapping/reclassify',
  `before_value` varchar(500) DEFAULT NULL,
  `after_value` varchar(500) DEFAULT NULL,
  `reason` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_change` (`version_id`,`code`,`change_type`),
  KEY `idx_code` (`code`),
  CONSTRAINT `fk_change_version` FOREIGN KEY (`version_id`) REFERENCES `ugt_tree_version` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='UGT 树变更日志（可追溯）';

-- ── ugt_external_map ──
CREATE TABLE `ugt_external_map` (
  `version_id` int unsigned NOT NULL,
  `code_system` varchar(16) NOT NULL,
  `ext_code` varchar(32) NOT NULL,
  `ugt_code` varchar(16) NOT NULL COMMENT '目标 UGT 节点（L1/L2/L3）',
  `method` enum('seed','llm','manual','matched','derived') NOT NULL DEFAULT 'seed',
  `confidence` decimal(3,2) DEFAULT NULL,
  `note` varchar(300) DEFAULT NULL,
  PRIMARY KEY (`version_id`,`code_system`,`ext_code`,`ugt_code`),
  KEY `idx_lookup` (`code_system`,`ext_code`,`version_id`),
  KEY `idx_ugt` (`ugt_code`),
  CONSTRAINT `fk_map_version` FOREIGN KEY (`version_id`) REFERENCES `ugt_map_version` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='外部码 → UGT 映射';

-- ── ugt_map_report ──
CREATE TABLE `ugt_map_report` (
  `code_system` varchar(16) NOT NULL,
  `ext_code` varchar(32) NOT NULL,
  `ext_level` tinyint NOT NULL,
  `ext_name` varchar(500) DEFAULT NULL,
  `ugt_code` varchar(16) DEFAULT NULL,
  `ugt_name` varchar(300) DEFAULT NULL,
  `ugt_level` tinyint DEFAULT NULL,
  `match_method` varchar(24) NOT NULL,
  `confidence` decimal(3,2) DEFAULT NULL,
  `rationale` varchar(500) DEFAULT NULL,
  `alternatives` varchar(300) DEFAULT NULL,
  `flags` varchar(32) DEFAULT NULL,
  `version_label` varchar(64) NOT NULL,
  `built_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`code_system`,`ext_code`),
  KEY `idx_ugt_map_system_flags` (`code_system`,`ugt_code`,`flags`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='映射总表：每个词表码一行，含空映射与标记';

-- ── ugt_map_version ──
CREATE TABLE `ugt_map_version` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `code_system` varchar(16) NOT NULL DEFAULT '',
  `label` varchar(64) NOT NULL COMMENT '如 unspsc-2024-seed-v1',
  `status` enum('draft','active','retired') NOT NULL DEFAULT 'draft',
  `note` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `activated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_label` (`label`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='映射版本：draft 评审中，active 唯一生效，retired 已下线';

-- ── ugt_node_definition ──
CREATE TABLE `ugt_node_definition` (
  `code` varchar(16) NOT NULL COMMENT 'UGT 节点码',
  `definition_zh` varchar(1000) NOT NULL DEFAULT '' COMMENT '中文定义',
  `definition_en` varchar(1000) NOT NULL DEFAULT '' COMMENT '英文定义',
  `includes_zh` varchar(1000) NOT NULL DEFAULT '' COMMENT '包含（可归入本节点的内容）',
  `excludes_zh` varchar(1000) NOT NULL DEFAULT '' COMMENT '不包含（明确排除、指引到别处）',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`code`),
  KEY `idx_updated` (`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='UGT 节点定义与边界说明（标准文本的一部分）';

-- ── ugt_tree_version ──
CREATE TABLE `ugt_tree_version` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `label` varchar(64) NOT NULL COMMENT '版本号，如 ugt-2026.12.14',
  `status` enum('draft','active','retired') NOT NULL DEFAULT 'draft',
  `note` varchar(500) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `activated_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tree_label` (`label`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='UGT 树版本（发布治理）';

-- ── ungm_1v1_appointments ──
CREATE TABLE `ungm_1v1_appointments` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `appointment_key` varchar(190) NOT NULL,
  `company_name` varchar(255) NOT NULL,
  `country` varchar(120) DEFAULT NULL,
  `city` varchar(120) DEFAULT NULL,
  `contact_person` varchar(190) NOT NULL,
  `contact_method` varchar(190) NOT NULL,
  `email` varchar(190) DEFAULT NULL,
  `industry` varchar(190) DEFAULT NULL,
  `consultation_needs` text,
  `status` varchar(30) NOT NULL DEFAULT 'new',
  `follow_up_logs` json DEFAULT NULL,
  `extra` json DEFAULT NULL,
  `raw_payload` json DEFAULT NULL,
  `ip` varchar(80) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `appointment_key` (`appointment_key`),
  KEY `idx_ungm_1v1_status_created` (`status`,`created_at`),
  KEY `idx_ungm_1v1_contact_method` (`contact_method`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='预约专业服务顾问';

-- ── upload_files ──
CREATE TABLE `upload_files` (
  `filename` varchar(120) NOT NULL COMMENT '文件名（全局唯一，license_<uid>_<ts>.<ext>）',
  `content` longblob NOT NULL COMMENT '文件字节本体',
  `content_type` varchar(100) NOT NULL DEFAULT 'application/octet-stream',
  `size_bytes` int unsigned NOT NULL DEFAULT '0',
  `uploaded_by` int unsigned DEFAULT NULL COMMENT '上传者 user id（文件名内嵌 uid 的冗余，便于按人清理）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`filename`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='文件上传表';

-- ── user_industry_prefs ──
CREATE TABLE `user_industry_prefs` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  `commodity_code` varchar(40) NOT NULL DEFAULT '' COMMENT '品目面码，可停在段/族/类/品目任一层；空=只订到大类',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_pref` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户行业偏好。';

-- ── user_interest_codes ──
CREATE TABLE `user_interest_codes` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `code` varchar(24) NOT NULL,
  `level` tinyint NOT NULL,
  `source` varchar(40) NOT NULL,
  `weight` decimal(8,2) NOT NULL DEFAULT '1.00',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_code_source` (`user_id`,`code`,`source`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户关注的公告编码。';

-- ── user_llm_config ──
CREATE TABLE `user_llm_config` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `provider_name` varchar(100) NOT NULL DEFAULT 'Custom',
  `base_url` varchar(500) NOT NULL,
  `api_key` varchar(500) NOT NULL,
  `model` varchar(100) NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT '1',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_active` (`user_id`,`is_active`),
  KEY `idx_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户所绑定的API KEY';

-- ── user_mfa ──
CREATE TABLE `user_mfa` (
  `user_id` bigint unsigned NOT NULL COMMENT '用户 ID（users.id）',
  `secret` varchar(512) DEFAULT NULL COMMENT '启用后的 TOTP 密钥（AES-256-GCM 加密）',
  `pending_secret` varchar(512) DEFAULT NULL COMMENT '绑定中的临时密钥（加密，未验证前不启用）',
  `enabled` tinyint(1) NOT NULL DEFAULT '0' COMMENT '是否启用两步验证',
  `recovery_hashes` text COMMENT '一次性恢复码 SHA-256 哈希 JSON 数组',
  `last_time_step` bigint DEFAULT NULL COMMENT '最近成功使用的时间步（防重放）',
  `fail_count` int NOT NULL DEFAULT '0' COMMENT '连续失败次数（审计/限流）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `updated_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户两步验证（TOTP，账号级）';

-- ── user_notice_views ──
CREATE TABLE `user_notice_views` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `notice_id` bigint unsigned DEFAULT NULL,
  `viewed_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `ip` varchar(45) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_user_time` (`user_id`,`viewed_at`),
  KEY `idx_notice_view` (`notice_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户查看过的公告。';

-- ── user_reco_feedback ──
CREATE TABLE `user_reco_feedback` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `notice_id` bigint unsigned NOT NULL,
  `action` enum('impression','click','dwell','scroll_end','quick_exit','revisit') NOT NULL,
  `variant` varchar(20) DEFAULT NULL,
  `session_id` varchar(64) DEFAULT NULL,
  `dwell_ms` int DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dedup` (`user_id`,`notice_id`,`session_id`,`action`),
  KEY `idx_user_time` (`user_id`,`created_at`),
  KEY `idx_notice_action` (`notice_id`,`action`),
  KEY `idx_variant` (`variant`,`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户行为反馈埋点表。';

-- ── user_search_log ──
CREATE TABLE `user_search_log` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL COMMENT '发起搜索的登录用户；NULL=匿名检索（按 visitor_hash 去重）',
  `q` varchar(200) DEFAULT NULL COMMENT '搜索关键词；NULL=未输入关键词(仅筛选检索)',
  `country` varchar(100) DEFAULT NULL COMMENT '国家筛选项',
  `filters` json DEFAULT NULL COMMENT '结构化筛选组合：code_id/deadline_from/deadline_to/deadline_within_days/notice_type/featured/sort/forced_level1_id',
  `result_cnt` int NOT NULL DEFAULT '0' COMMENT '本次检索返回结果总数',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '检索发生时间',
  `visitor_hash` char(64) DEFAULT NULL COMMENT '匿名访客哈希 sha256(日盐|IP|UA)；不存原始 IP',
  `q_norm` varchar(120) DEFAULT NULL COMMENT '归一化检索词（小写/全半角/压缩空白/去高级语法），热门聚合键',
  `locale` varchar(10) DEFAULT NULL COMMENT '检索时界面语言',
  `source` varchar(20) DEFAULT NULL COMMENT '检索来源入口（unified-search 等）',
  `is_bot` tinyint(1) NOT NULL DEFAULT '0' COMMENT '疑似爬虫/脚本检索：1=计入日志但不进热门聚合',
  PRIMARY KEY (`id`),
  KEY `idx_user_time` (`user_id`,`created_at`),
  KEY `idx_zero_result` (`result_cnt`,`created_at`),
  KEY `idx_created` (`created_at`),
  KEY `idx_norm_time` (`q_norm`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='公告搜索行为日志。(登录+匿名去标识化；首页热门搜索聚合源)';

-- ── user_supplier_pool ──
CREATE TABLE `user_supplier_pool` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL COMMENT '所属用户',
  `supplier_id` bigint unsigned DEFAULT NULL COMMENT '关联 supplier 表',
  `source` varchar(20) NOT NULL DEFAULT 'manual' COMMENT '来源: platform/manual',
  `notes` text COMMENT '私有备注',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_supplier` (`user_id`,`supplier_id`),
  KEY `idx_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='业务员的供应商库。';

-- ── users ──
CREATE TABLE `users` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT COMMENT '用户 ID（影子表重排后自 1 连续；业务身份锚点仍是 phone）',
  `email` varchar(190) DEFAULT NULL COMMENT '邮箱（注册不强制，可个人中心补绑；登录双轨之一）',
  `phone` varchar(20) DEFAULT NULL COMMENT '手机号（注册即登录账号，唯一）',
  `phone_verified` tinyint(1) NOT NULL DEFAULT '0' COMMENT '手机号是否已验证 0否/1是',
  `display_name` varchar(190) DEFAULT NULL COMMENT '真实姓名（注册填写；不进入任何对外 API 响应）',
  `nickname` varchar(100) DEFAULT NULL COMMENT '对外展示昵称',
  `password_hash` varchar(128) DEFAULT NULL COMMENT '密码哈希（不存明文）',
  `password_hash_type` varchar(20) NOT NULL DEFAULT 'sha256' COMMENT '哈希算法：bcrypt=新 / sha256=存量兼容（登录时可透明升级）',
  `account_status` varchar(30) NOT NULL DEFAULT 'pending' COMMENT '账号状态；disabled/rejected 登录与刷新均拒绝',
  `user_type` varchar(20) NOT NULL DEFAULT 'enterprise' COMMENT '用户类型 personal=个人 / enterprise=企业',
  `supplier_id` bigint unsigned DEFAULT NULL COMMENT '绑定的企业档案 ID（supplier.id）',
  `supplier_link_status` varchar(30) NOT NULL DEFAULT 'none' COMMENT '企业关联状态；verified 才随登录下发企业信息',
  `referral_code` varchar(20) DEFAULT NULL COMMENT '注册时填写的邀请码（拉新归因）',
  `referral_employee_id` int unsigned DEFAULT NULL COMMENT '邀请码对应员工 ID（crm_employees.id）',
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '注册时间',
  `updated_at` datetime DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP COMMENT '资料最后修改时间',
  `email_verified` tinyint(1) NOT NULL DEFAULT '0' COMMENT '邮箱是否已验证 0否/1是',
  `last_login_at` datetime DEFAULT NULL COMMENT '最近登录时间',
  `invite_code` varchar(32) DEFAULT NULL COMMENT '渠道商邀请码（注册归因，门户注册写入）',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_phone` (`phone`),
  KEY `idx_user_type` (`user_type`),
  KEY `idx_supplier_link` (`supplier_id`,`supplier_link_status`),
  KEY `idx_referral` (`referral_employee_id`,`referral_code`),
  KEY `idx_created_at` (`created_at`),
  KEY `idx_supplier_id` (`supplier_id`),
  KEY `idx_users_invite_code` (`invite_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户主表';

SET FOREIGN_KEY_CHECKS = 1;
