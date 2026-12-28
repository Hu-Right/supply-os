import { describe, expect, it, vi } from "vitest";
import type { Pool } from "mysql2/promise";
import { listAwardLots } from "@/lib/services/procurement/award-lots";

describe("listAwardLots", () => {
  it("返回每个标包的中标供应商、金额、理由和定标时间", async () => {
    const query = vi.fn().mockResolvedValue([[
      {
        id: 3, lot_id: 8, lot_no: "LOT-01", title: "首批设备",
        response_id: 9, supplier_id: 5, company: "示例供应商",
        amount: "120000.00", currency: "CNY", reason: "最低合格报价",
        created_ts: 1777593600,
      },
    ]]);
    const pool = { query } as unknown as Pool;

    expect(await listAwardLots(pool, 7)).toEqual([{
      id: 3,
      lotId: 8,
      lotNo: "LOT-01",
      lotTitle: "首批设备",
      responseId: 9,
      supplierId: 5,
      company: "示例供应商",
      amount: "120000.00",
      currency: "CNY",
      reason: "最低合格报价",
      decidedAt: 1777593600,
    }]);
  });
});
