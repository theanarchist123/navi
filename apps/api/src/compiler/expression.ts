import jsep from "jsep";

type ValueType = "number" | "string" | "boolean";

export interface ExpressionIssue {
  code: string;
  message: string;
}

const ALLOWED_BINARY = new Set(["+", "-", "*", "/", "%", "<", ">", "<=", ">=", "==", "!=", "&&", "||"]);
const ALLOWED_UNARY = new Set(["-", "!"]);

/** Allowed functions and their (fixed) argument and result types. No other calls are permitted. */
const FUNCTIONS: Record<string, { args: ValueType[]; result: ValueType }> = {
  min: { args: ["number", "number"], result: "number" },
  max: { args: ["number", "number"], result: "number" },
  abs: { args: ["number"], result: "number" },
  round: { args: ["number"], result: "number" },
};

interface Node {
  type: string;
  [key: string]: unknown;
}

/**
 * Parses and type-checks an expression without ever executing it.
 * Returns the inferred result type or a list of issues.
 */
export function checkExpression(
  expression: string,
  inputs: Record<string, ValueType>,
): { resultType?: ValueType; issues: ExpressionIssue[] } {
  const issues: ExpressionIssue[] = [];
  let ast: Node;
  try {
    ast = jsep(expression) as unknown as Node;
  } catch (e) {
    return {
      issues: [{ code: "expression.parse", message: e instanceof Error ? e.message : "parse error" }],
    };
  }
  const fail = (code: string, message: string): undefined => {
    issues.push({ code, message });
    return undefined;
  };

  const visit = (n: Node): ValueType | undefined => {
    switch (n.type) {
      case "Literal": {
        const v = n.value;
        if (typeof v === "number") return "number";
        if (typeof v === "string") return "string";
        if (typeof v === "boolean") return "boolean";
        return fail("expression.literal", "Unsupported literal");
      }
      case "Identifier": {
        const name = String(n.name);
        const t = inputs[name];
        return t ?? fail("expression.unknown-input", `Unknown input "${name}"`);
      }
      case "UnaryExpression": {
        const op = String(n.operator);
        if (!ALLOWED_UNARY.has(op)) return fail("expression.operator", `Unsupported operator "${op}"`);
        const t = visit(n.argument as Node);
        if (t === undefined) return undefined;
        const want = op === "!" ? "boolean" : "number";
        if (t !== want) return fail("expression.type", `Operator "${op}" requires ${want}`);
        return want;
      }
      case "BinaryExpression": {
        const op = String(n.operator);
        if (!ALLOWED_BINARY.has(op)) return fail("expression.operator", `Unsupported operator "${op}"`);
        const l = visit(n.left as Node);
        const r = visit(n.right as Node);
        if (l === undefined || r === undefined) return undefined;
        if (["+", "-", "*", "/", "%"].includes(op)) {
          if (l !== "number" || r !== "number") return fail("expression.type", `Operator "${op}" requires numbers`);
          return "number";
        }
        if (["<", ">", "<=", ">="].includes(op)) {
          if (l !== "number" || r !== "number") return fail("expression.type", `Operator "${op}" requires numbers`);
          return "boolean";
        }
        if (op === "&&" || op === "||") {
          if (l !== "boolean" || r !== "boolean") return fail("expression.type", `Operator "${op}" requires booleans`);
          return "boolean";
        }
        if (l !== r) return fail("expression.type", `Cannot compare ${l} with ${r}`);
        return "boolean";
      }
      case "CallExpression": {
        const callee = n.callee as Node;
        if (callee.type !== "Identifier") return fail("expression.call", "Only plain function calls are allowed");
        const name = String(callee.name);
        const fn = FUNCTIONS[name];
        if (!fn) return fail("expression.function", `Function "${name}" is not allowed`);
        const args = n.arguments as Node[];
        if (args.length !== fn.args.length) {
          return fail("expression.arity", `${name} expects ${fn.args.length} argument(s)`);
        }
        let ok = true;
        args.forEach((a, i) => {
          const t = visit(a);
          if (t === undefined) ok = false;
          else if (t !== fn.args[i]) {
            ok = false;
            fail("expression.type", `Argument ${i + 1} of ${name} must be ${fn.args[i]}`);
          }
        });
        return ok ? fn.result : undefined;
      }
      default:
        return fail("expression.syntax", `Unsupported syntax "${n.type}"`);
    }
  };

  const resultType = visit(ast);
  return issues.length > 0 ? { issues } : { resultType, issues };
}

export type ExpressionValue = number | string | boolean;

/**
 * Evaluates an already type-checked expression by walking its syntax tree (nothing is executed as code).
 * Returns null when an input is missing or the result is not a finite value (e.g. division by zero).
 */
export function evaluateExpression(expression: string, values: Record<string, ExpressionValue>): ExpressionValue | null {
  const fns: Record<string, (...a: number[]) => number> = { min: Math.min, max: Math.max, abs: Math.abs, round: Math.round };
  const ops: Record<string, (a: any, b: any) => ExpressionValue> = {
    "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => a / b, "%": (a, b) => a % b,
    "<": (a, b) => a < b, ">": (a, b) => a > b, "<=": (a, b) => a <= b, ">=": (a, b) => a >= b,
    "==": (a, b) => a === b, "!=": (a, b) => a !== b, "&&": (a, b) => a && b, "||": (a, b) => a || b,
  };
  const visit = (n: Node): ExpressionValue | null => {
    if (n.type === "Literal") return n.value as ExpressionValue;
    if (n.type === "Identifier") return Object.hasOwn(values, String(n.name)) ? values[String(n.name)]! : null;
    if (n.type === "UnaryExpression") {
      const v = visit(n.argument as Node);
      return v === null ? null : n.operator === "!" ? !v : -(v as number);
    }
    if (n.type === "BinaryExpression") {
      const l = visit(n.left as Node);
      const r = visit(n.right as Node);
      const op = ops[String(n.operator)];
      return l === null || r === null || !op ? null : op(l, r);
    }
    if (n.type === "CallExpression") {
      const fn = fns[String((n.callee as Node).name)];
      const args = (n.arguments as Node[]).map(visit);
      return fn && args.every((a) => typeof a === "number") ? fn(...(args as number[])) : null;
    }
    return null;
  };
  try {
    const result = visit(jsep(expression) as unknown as Node);
    return typeof result === "number" && !Number.isFinite(result) ? null : result;
  } catch {
    return null;
  }
}
