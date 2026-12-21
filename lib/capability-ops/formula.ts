import {
  paramList,
  paramNumber,
  paramString,
  type CapabilityResult,
  type CapabilityRunContext,
  type CapabilityValue,
} from "../capability-runtime";

// Evaluates the arithmetic expression the contract declared over the visitor's
// numeric inputs. The expression is parsed here rather than passed to eval, so
// a malformed or hostile expression can only ever fail to parse.

type Token = { kind: "number" | "name" | "op" | "paren" | "comma"; value: string };

const PRECEDENCE: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2, "%": 2, "^": 3 };
const FUNCTIONS: Record<string, (args: number[]) => number> = {
  min: (args) => Math.min(...args),
  max: (args) => Math.max(...args),
  round: ([value]) => Math.round(value),
  floor: ([value]) => Math.floor(value),
  ceil: ([value]) => Math.ceil(value),
  abs: ([value]) => Math.abs(value),
  sqrt: ([value]) => Math.sqrt(value),
};

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\s*(\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*|[()+\-*/%^,])/y;
  let index = 0;
  while (index < expression.length) {
    pattern.lastIndex = index;
    const match = pattern.exec(expression);
    if (!match) throw new Error(`unexpected character at position ${index}`);
    index = pattern.lastIndex;
    const value = match[1];
    if (/^\d/.test(value)) tokens.push({ kind: "number", value });
    else if (/^[A-Za-z_]/.test(value)) tokens.push({ kind: "name", value });
    else if (value === "(" || value === ")") tokens.push({ kind: "paren", value });
    else if (value === ",") tokens.push({ kind: "comma", value });
    else tokens.push({ kind: "op", value });
  }
  return tokens;
}

/** Shunting-yard to RPN, then a stack evaluation. No dynamic code anywhere. */
function evaluate(expression: string, variables: Record<string, number>): number {
  const output: Token[] = [];
  const stack: Token[] = [];
  const argCounts: number[] = [];
  const tokens = tokenize(expression);

  tokens.forEach((token, position) => {
    if (token.kind === "number") return void output.push(token);
    if (token.kind === "name") {
      const next = tokens[position + 1];
      if (next && next.kind === "paren" && next.value === "(") {
        stack.push(token);
        argCounts.push(1);
      } else {
        output.push(token);
      }
      return;
    }
    if (token.kind === "comma") {
      while (stack.length && !(stack[stack.length - 1].kind === "paren" && stack[stack.length - 1].value === "(")) {
        output.push(stack.pop()!);
      }
      if (argCounts.length) argCounts[argCounts.length - 1] += 1;
      return;
    }
    if (token.kind === "op") {
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.kind !== "op" || PRECEDENCE[top.value] < PRECEDENCE[token.value]) break;
        if (token.value === "^" && PRECEDENCE[top.value] === PRECEDENCE[token.value]) break;
        output.push(stack.pop()!);
      }
      stack.push(token);
      return;
    }
    if (token.value === "(") return void stack.push(token);
    while (stack.length && !(stack[stack.length - 1].kind === "paren" && stack[stack.length - 1].value === "(")) {
      output.push(stack.pop()!);
    }
    if (!stack.length) throw new Error("unbalanced parentheses");
    stack.pop();
    if (stack.length && stack[stack.length - 1].kind === "name") {
      const fn = stack.pop()!;
      output.push({ kind: "name", value: `${fn.value}/${argCounts.pop() ?? 1}` });
    }
  });
  while (stack.length) {
    const token = stack.pop()!;
    if (token.kind === "paren") throw new Error("unbalanced parentheses");
    output.push(token);
  }

  const values: number[] = [];
  for (const token of output) {
    if (token.kind === "number") { values.push(Number(token.value)); continue; }
    if (token.kind === "name") {
      const [name, arity] = token.value.split("/");
      const fn = FUNCTIONS[name];
      if (fn) {
        const args = values.splice(values.length - Number(arity || 1));
        values.push(fn(args));
        continue;
      }
      if (!(name in variables)) throw new Error(`unknown value “${name}”`);
      values.push(variables[name]);
      continue;
    }
    const right = values.pop();
    const left = values.pop();
    if (left === undefined || right === undefined) throw new Error("incomplete expression");
    if (token.value === "+") values.push(left + right);
    else if (token.value === "-") values.push(left - right);
    else if (token.value === "*") values.push(left * right);
    else if (token.value === "/") values.push(right === 0 ? NaN : left / right);
    else if (token.value === "%") values.push(right === 0 ? NaN : left % right);
    else values.push(left ** right);
  }
  if (values.length !== 1) throw new Error("incomplete expression");
  return values[0];
}

export async function run(
  values: Record<string, CapabilityValue>,
  context: CapabilityRunContext,
): Promise<CapabilityResult> {
  const expression = paramString(context.params, "expression");
  if (!expression) return { status: "error", message: "This calculation is not configured." };

  const variables: Record<string, number> = {};
  const missing: string[] = [];
  for (const [id, value] of Object.entries(values)) {
    if (value instanceof File || value === null) continue;
    const numeric = Number(value);
    if (value === "" || Number.isNaN(numeric)) { missing.push(id); continue; }
    variables[id] = numeric;
  }
  if (!Object.keys(variables).length) {
    return { status: "empty", message: "Enter the values to calculate." };
  }

  let result: number;
  try {
    result = evaluate(expression, variables);
  } catch (error) {
    return {
      status: "error",
      message: "That calculation could not be completed.",
      detail: error instanceof Error ? error.message : undefined,
    };
  }
  if (!Number.isFinite(result)) {
    return {
      status: "error",
      message: "The result is not a number.",
      detail: missing.length
        ? `Check the values for ${missing.join(", ")}; a division by zero also produces this.`
        : "A division by zero produces this.",
    };
  }

  const precision = paramNumber(context.params, "precision", 2);
  const unit = paramString(context.params, "unit");
  const formatted = `${result.toFixed(precision)}${unit ? ` ${unit}` : ""}`;

  // Bands turn a bare number into the judgement a checker exists to give.
  let status: string | undefined;
  let bandLabel: string | undefined;
  for (const band of paramList(context.params, "bands")) {
    const [upTo, bandStatus, label] = band.split("|");
    if (result <= Number(upTo)) { status = bandStatus; bandLabel = label; break; }
  }

  return {
    status: "success",
    value: { label: bandLabel ?? "Result", value: formatted, status },
    diagnostics: [
      { label: "Expression", value: expression },
      ...Object.entries(variables).map(([id, value]) => ({ label: id, value: String(value) })),
    ],
  };
}
