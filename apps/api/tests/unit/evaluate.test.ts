import { describe, expect, it } from "vitest";
import { fieldsFor } from "@opshub/contracts";
import { evaluateExpression } from "../../src/compiler/expression.js";

describe("calculated values", () => {
  it("evaluates arithmetic, comparisons and functions", () => {
    expect(evaluateExpression("max(reorderLevel - onHand, 0)", { reorderLevel: 10, onHand: 4 })).toBe(6);
    expect(evaluateExpression("onHand < reorderLevel && !flag", { reorderLevel: 10, onHand: 4, flag: false })).toBe(true);
  });

  it("gives no value for a missing input, division by zero or unsupported syntax", () => {
    expect(evaluateExpression("price * onHand", { onHand: 4 })).toBeNull();
    expect(evaluateExpression("onHand / 0", { onHand: 4 })).toBeNull();
    expect(evaluateExpression("constructor", {})).toBeNull();
  });
});

describe("fields on a form", () => {
  it("adds a module's custom fields to that module's form only", () => {
    const config = {
      fields: [],
      customFields: [{ id: "f1", nodeId: "n1", name: "reason", type: "string" as const, required: true }],
      modules: { nodes: [{ id: "n1", moduleType: "return-management" as const, position: { x: 0, y: 0 }, config: {} }], edges: [] },
    };
    expect(fieldsFor(config, "return")).toMatchObject([{ key: "reason", type: "text", required: true }]);
    expect(fieldsFor(config, "request_line")).toEqual([]);
  });
});
