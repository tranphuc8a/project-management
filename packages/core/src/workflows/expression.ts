/**
 * Declarative node references and a tiny condition language (pure).
 *
 * Nothing here evaluates code: a reference is `${nodes.<id>.<field>}` and a condition is a
 * comparison of such references with literals, combined with `&&`, `||`, `!` and parentheses.
 */

export type NodeRefField = 'output' | 'exitCode' | 'status';

export interface NodeValueRef {
  /** The text as written, for error messages. */
  text: string;
  nodeId: string;
  field: NodeRefField;
  /** True when the text looked like a node reference but is not one (typo in the field, ...). */
  malformed: boolean;
}

export type NodeValue = string | number | null;

const TEMPLATE_PATTERN = /\$\{([^}]*)\}/g;
const REF_PATTERN = /^nodes\.([A-Za-z0-9_-]+)\.(output|exitCode|status)$/;

/** Every `${nodes...}` reference in a text. Other `${...}` text is left alone. */
export function collectTemplateRefs(text: string): NodeValueRef[] {
  const refs: NodeValueRef[] = [];
  for (const match of text.matchAll(TEMPLATE_PATTERN)) {
    const inner = match[1] ?? '';
    const parsed = REF_PATTERN.exec(inner);
    if (parsed) {
      refs.push({
        text: match[0],
        nodeId: parsed[1] as string,
        field: parsed[2] as NodeRefField,
        malformed: false,
      });
    } else if (/^\s*nodes\b/.test(inner)) {
      refs.push({ text: match[0], nodeId: '', field: 'output', malformed: true });
    }
  }
  return refs;
}

export const valueToText = (value: NodeValue): string => (value === null ? '' : String(value));

/** Substitutes node references; the result is plain data (never parsed or executed). */
export function resolveTemplate(
  text: string,
  lookup: (nodeId: string, field: NodeRefField) => NodeValue,
): string {
  return text.replace(TEMPLATE_PATTERN, (whole, inner: string) => {
    const parsed = REF_PATTERN.exec(inner);
    if (!parsed) return whole;
    return valueToText(lookup(parsed[1] as string, parsed[2] as NodeRefField));
  });
}

// ---------------------------------------------------------------------------------------------
// Condition language
// ---------------------------------------------------------------------------------------------

export type ComparisonOperator = '==' | '!=' | '<' | '<=' | '>' | '>=' | 'contains';
type Literal = string | number | boolean | null;

export type Operand =
  | { kind: 'ref'; nodeId: string; field: NodeRefField; text: string }
  | { kind: 'literal'; value: Literal };

export type ConditionExpression =
  | { kind: 'compare'; op: ComparisonOperator; left: Operand; right: Operand }
  | { kind: 'and' | 'or'; left: ConditionExpression; right: ConditionExpression }
  | { kind: 'not'; operand: ConditionExpression };

type Token =
  | { type: 'ref'; value: string }
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'word'; value: string }
  | { type: 'op'; value: string };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index] as string;
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    const rest = source.slice(index);
    const op = /^(==|!=|<=|>=|&&|\|\||<|>|!|\(|\))/.exec(rest);
    if (op) {
      tokens.push({ type: 'op', value: op[1] as string });
      index += (op[1] as string).length;
      continue;
    }
    if (char === '"' || char === "'") {
      let value = '';
      let cursor = index + 1;
      let closed = false;
      while (cursor < source.length) {
        const current = source[cursor] as string;
        if (current === '\\' && cursor + 1 < source.length) {
          value += source[cursor + 1] as string;
          cursor += 2;
        } else if (current === char) {
          closed = true;
          cursor += 1;
          break;
        } else {
          value += current;
          cursor += 1;
        }
      }
      if (!closed) throw new SyntaxError('Unterminated string in condition.');
      tokens.push({ type: 'string', value });
      index = cursor;
      continue;
    }
    const number = /^-?\d+(\.\d+)?/.exec(rest);
    if (number) {
      tokens.push({ type: 'number', value: Number(number[0]) });
      index += number[0].length;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(rest);
    if (word) {
      const text = word[0];
      tokens.push(
        text.startsWith('nodes.') ? { type: 'ref', value: text } : { type: 'word', value: text },
      );
      index += text.length;
      continue;
    }
    throw new SyntaxError(`Unexpected character "${char}" in condition.`);
  }
  return tokens;
}

class Parser {
  private position = 0;
  private readonly tokens: readonly Token[];

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  parse(): ConditionExpression {
    const expression = this.parseOr();
    if (this.position < this.tokens.length) {
      throw new SyntaxError('Unexpected trailing input in condition.');
    }
    return expression;
  }

  private peek(): Token | undefined {
    return this.tokens[this.position];
  }

  private isOp(value: string): boolean {
    const token = this.peek();
    return token?.type === 'op' && token.value === value;
  }

  private parseOr(): ConditionExpression {
    let left = this.parseAnd();
    while (this.isOp('||')) {
      this.position += 1;
      left = { kind: 'or', left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): ConditionExpression {
    let left = this.parseUnary();
    while (this.isOp('&&')) {
      this.position += 1;
      left = { kind: 'and', left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): ConditionExpression {
    if (this.isOp('!')) {
      this.position += 1;
      return { kind: 'not', operand: this.parseUnary() };
    }
    if (this.isOp('(')) {
      this.position += 1;
      const inner = this.parseOr();
      if (!this.isOp(')')) throw new SyntaxError('Missing ")" in condition.');
      this.position += 1;
      return inner;
    }
    const left = this.parseOperand();
    const token = this.peek();
    let op: ComparisonOperator | undefined;
    if (token?.type === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(token.value)) {
      op = token.value as ComparisonOperator;
    } else if (token?.type === 'word' && token.value === 'contains') {
      op = 'contains';
    }
    if (!op)
      throw new SyntaxError('Expected a comparison operator (==, !=, <, <=, >, >=, contains).');
    this.position += 1;
    return { kind: 'compare', op, left, right: this.parseOperand() };
  }

  private parseOperand(): Operand {
    const token = this.peek();
    if (!token) throw new SyntaxError('Unexpected end of condition.');
    this.position += 1;
    switch (token.type) {
      case 'number':
      case 'string':
        return { kind: 'literal', value: token.value };
      case 'ref': {
        const parsed = REF_PATTERN.exec(token.value);
        if (!parsed) {
          throw new SyntaxError(
            `"${token.value}" is not a node reference; use nodes.<id>.output|exitCode|status.`,
          );
        }
        return {
          kind: 'ref',
          nodeId: parsed[1] as string,
          field: parsed[2] as NodeRefField,
          text: token.value,
        };
      }
      case 'word':
        if (token.value === 'true') return { kind: 'literal', value: true };
        if (token.value === 'false') return { kind: 'literal', value: false };
        if (token.value === 'null') return { kind: 'literal', value: null };
        throw new SyntaxError(`Unknown word "${token.value}" in condition.`);
      default:
        throw new SyntaxError(`Unexpected "${token.value}" in condition.`);
    }
  }
}

/** Parses a condition; throws `SyntaxError` with a readable message. */
export function parseCondition(source: string): ConditionExpression {
  return new Parser(tokenize(source)).parse();
}

export function collectExpressionRefs(expression: ConditionExpression): NodeValueRef[] {
  switch (expression.kind) {
    case 'compare':
      return [expression.left, expression.right].flatMap((operand) =>
        operand.kind === 'ref'
          ? [{ text: operand.text, nodeId: operand.nodeId, field: operand.field, malformed: false }]
          : [],
      );
    case 'not':
      return collectExpressionRefs(expression.operand);
    default:
      return [
        ...collectExpressionRefs(expression.left),
        ...collectExpressionRefs(expression.right),
      ];
  }
}

function compare(op: ComparisonOperator, left: Literal, right: Literal): boolean {
  switch (op) {
    case '==':
      return left === right;
    case '!=':
      return left !== right;
    case 'contains':
      return typeof left === 'string' && typeof right === 'string' && left.includes(right);
    default:
      if (typeof left !== 'number' || typeof right !== 'number') return false;
      if (op === '<') return left < right;
      if (op === '<=') return left <= right;
      if (op === '>') return left > right;
      return left >= right;
  }
}

export function evaluateCondition(
  expression: ConditionExpression,
  lookup: (nodeId: string, field: NodeRefField) => NodeValue,
): boolean {
  const value = (operand: Operand): Literal =>
    operand.kind === 'literal' ? operand.value : lookup(operand.nodeId, operand.field);
  switch (expression.kind) {
    case 'compare':
      return compare(expression.op, value(expression.left), value(expression.right));
    case 'and':
      return (
        evaluateCondition(expression.left, lookup) && evaluateCondition(expression.right, lookup)
      );
    case 'or':
      return (
        evaluateCondition(expression.left, lookup) || evaluateCondition(expression.right, lookup)
      );
    case 'not':
      return !evaluateCondition(expression.operand, lookup);
  }
}
