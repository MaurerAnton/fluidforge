// SPDX-License-Identifier: AGPL-3.0-only
// IEC/DIN EN 60848 GRAFCET expression lexer, recursive-descent AST parser, and stateful evaluator.

export type GrafcetValue = boolean | number;

export type GrafcetExpr =
  | { kind: 'literal'; value: GrafcetValue; raw: string }
  | { kind: 'identifier'; name: string }
  | { kind: 'unary'; op: 'NOT' | 'NEG' | 'RE' | 'FE'; operand: GrafcetExpr }
  | {
      kind: 'binary';
      op: 'OR' | 'XOR' | 'AND' | 'EQ' | 'NEQ' | 'LT' | 'LTE' | 'GT' | 'GTE' | 'ADD' | 'SUB' | 'MUL' | 'DIV';
      left: GrafcetExpr;
      right: GrafcetExpr;
    }
  | {
      kind: 'time_qualifier';
      delayOnMs: number;
      delayOffMs?: number;
      body: GrafcetExpr;
    };

export interface GrafcetTimeState {
  subValue: boolean;
  onElapsedS: number;
  offElapsedS: number;
  phase: 'idle' | 'delaying_on' | 'active' | 'delaying_off';
}

export interface GrafcetEvalContext {
  /** Resolve active step state for canonical keys 'X1', '1', or 'S1'. Returns undefined if unknown. */
  stepActive?: (stepId: string) => boolean | undefined;
  /** Resolve elapsed time in seconds for a step (used by X1.t). */
  stepTimeS?: (stepId: string) => number | undefined;
  /** Convenience record lookup for active steps when stepActive callback is omitted. */
  steps?: Record<string, boolean>;
  /** Convenience record lookup for step timers in seconds when stepTimeS callback is omitted. */
  stepTimes?: Record<string, number>;
  /** Internal GRAFCET/PLC variables (read and mutated by assignments). */
  variables: Record<string, GrafcetValue>;
  /** External signal inputs (sensors, switches, PLC inputs, FluidSIM labels). */
  inputs?: Record<string, GrafcetValue>;
  /** Simulation integration step in seconds for time qualifiers. */
  dtS?: number;
  /** Current simulation time in seconds. */
  nowS?: number;
  /** Namespace prefix isolating edge/timer state per transition or monitor. */
  scopeKey?: string;
  /** Mutable edge state map for RE/FE tracking across ticks. */
  edgeState?: Map<string, boolean>;
  /**
   * Optional read-only previous-scan edge snapshot. When provided during multi-micro-step
   * scans, RE/FE compare against the pre-scan snapshot while writing results into edgeState.
   */
  edgePrev?: Map<string, boolean>;
  /** Mutable timer state map for time qualifiers across ticks. */
  timeState?: Map<string, GrafcetTimeState>;
}

export interface GrafcetValidationResult {
  valid: boolean;
  errors: string[];
  ast?: GrafcetExpr;
}

export interface GrafcetAssignmentResult {
  ok: boolean;
  target?: string;
  value?: GrafcetValue;
  error?: string;
}

export class GrafcetExpressionSyntaxError extends Error {
  position: number;

  constructor(message: string, position = 0) {
    super(message);
    this.name = 'GrafcetExpressionSyntaxError';
    this.position = position;
  }
}

type TokenKind =
  | 'NUMBER'
  | 'DURATION'
  | 'IDENT'
  | 'PLUS'
  | 'MINUS'
  | 'STAR'
  | 'SLASH'
  | 'CARET'
  | 'AMP'
  | 'PIPE'
  | 'BANG'
  | 'TILDE'
  | 'EQ'
  | 'NEQ'
  | 'LT'
  | 'LTE'
  | 'GT'
  | 'GTE'
  | 'ASSIGN'
  | 'AND'
  | 'OR'
  | 'XOR'
  | 'NOT'
  | 'LPAREN'
  | 'RPAREN'
  | 'DOT'
  | 'COMMA'
  | 'SEMI'
  | 'ARROW_UP'
  | 'ARROW_DOWN'
  | 'EOF';

interface Token {
  kind: TokenKind;
  text: string;
  value?: number;
  position: number;
}

const STEP_ACTIVE_RE = /^X(\d+)$/i;
const STEP_TIME_RE = /^X(\d+)\.t$/i;

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isAlpha(ch: string): boolean {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_';
}

function isIdentContinuation(ch: string): boolean {
  return isAlpha(ch) || isDigit(ch);
}

function matchDurationUnit(input: string, pos: number): { units: 'ms' | 's' | 'm' | 'min'; length: number } | null {
  const remainder = input.slice(pos);
  const lower = remainder.toLowerCase();

  const candidates: Array<{ units: 'ms' | 's' | 'm' | 'min'; length: number }> = [
    { units: 'min', length: 3 },
    { units: 'ms', length: 2 },
    { units: 's', length: 1 },
    { units: 'm', length: 1 },
  ];

  for (const candidate of candidates) {
    if (lower.startsWith(candidate.units)) {
      const nextChar = input[pos + candidate.length];
      if (nextChar === undefined || !isIdentContinuation(nextChar)) {
        return candidate;
      }
    }
  }
  return null;
}

function durationToMs(amount: number, units: 'ms' | 's' | 'm' | 'min'): number {
  switch (units) {
    case 'ms':
      return amount;
    case 's':
      return amount * 1000;
    case 'm':
    case 'min':
      return amount * 60_000;
  }
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  const n = input.length;
  let i = 0;
  let expectingOperand = true;

  while (i < n) {
    const ch = input[i]!;

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }

    // Block comments (* ... *)
    if (ch === '(' && input[i + 1] === '*') {
      const start = i;
      i += 2;
      let closed = false;
      while (i < n - 1) {
        if (input[i] === '*' && input[i + 1] === ')') {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new GrafcetExpressionSyntaxError('Unterminated block comment', start);
      }
      continue;
    }

    // Two-character operators
    const two = input.slice(i, i + 2);
    if (two === ':=') {
      tokens.push({ kind: 'ASSIGN', text: two, position: i });
      i += 2;
      expectingOperand = true;
      continue;
    }
    if (two === '==') {
      tokens.push({ kind: 'EQ', text: two, position: i });
      i += 2;
      expectingOperand = true;
      continue;
    }
    if (two === '!=' || two === '<>') {
      tokens.push({ kind: 'NEQ', text: two, position: i });
      i += 2;
      expectingOperand = true;
      continue;
    }
    if (two === '<=') {
      tokens.push({ kind: 'LTE', text: two, position: i });
      i += 2;
      expectingOperand = true;
      continue;
    }
    if (two === '>=') {
      tokens.push({ kind: 'GTE', text: two, position: i });
      i += 2;
      expectingOperand = true;
      continue;
    }
    if (two === '&&') {
      tokens.push({ kind: 'AND', text: two, position: i });
      i += 2;
      expectingOperand = true;
      continue;
    }
    if (two === '||') {
      tokens.push({ kind: 'OR', text: two, position: i });
      i += 2;
      expectingOperand = true;
      continue;
    }

    // Leading-hyphen FluidSIM identifiers: -MB1, -Y1, -SF1
    if (ch === '-' && expectingOperand && i + 1 < n && isAlpha(input[i + 1]!)) {
      const start = i;
      i += 1;
      while (i < n) {
        const c = input[i]!;
        if (isIdentContinuation(c)) {
          i += 1;
        } else if (c === '.' && i + 1 < n && isAlpha(input[i + 1]!)) {
          i += 1;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'IDENT', text: input.slice(start, i), position: start });
      expectingOperand = false;
      continue;
    }

    // Number, duration literal (0.5s, 500ms, 2m, 2min), or digit-leading identifier (1_Auto)
    if (isDigit(ch)) {
      const start = i;
      while (i < n && isDigit(input[i]!)) {
        i += 1;
      }
      if (input[i] === '.' && i + 1 < n && isDigit(input[i + 1]!)) {
        i += 1;
        while (i < n && isDigit(input[i]!)) {
          i += 1;
        }
      }
      const numText = input.slice(start, i);
      const numVal = Number.parseFloat(numText);

      const unitMatch = matchDurationUnit(input, i);
      if (unitMatch) {
        i += unitMatch.length;
        tokens.push({
          kind: 'DURATION',
          text: input.slice(start, i),
          value: durationToMs(numVal, unitMatch.units),
          position: start,
        });
        expectingOperand = false;
        continue;
      }

      // If immediately followed by letters/underscore (e.g., 1_Auto, 10A), treat as FluidSIM identifier.
      if (i < n && isAlpha(input[i]!)) {
        while (i < n) {
          const c = input[i]!;
          if (isIdentContinuation(c)) {
            i += 1;
          } else if (c === '.' && i + 1 < n && isAlpha(input[i + 1]!)) {
            i += 1;
          } else {
            break;
          }
        }
        tokens.push({ kind: 'IDENT', text: input.slice(start, i), position: start });
        expectingOperand = false;
        continue;
      }

      tokens.push({ kind: 'NUMBER', text: numText, value: numVal, position: start });
      expectingOperand = false;
      continue;
    }

    // Standard identifiers and keywords
    if (isAlpha(ch)) {
      const start = i;
      while (i < n) {
        const c = input[i]!;
        if (isIdentContinuation(c)) {
          i += 1;
        } else if (c === '.' && i + 1 < n && isAlpha(input[i + 1]!)) {
          i += 1;
        } else {
          break;
        }
      }
      const text = input.slice(start, i);
      const upper = text.toUpperCase();
      if (upper === 'AND') {
        tokens.push({ kind: 'AND', text, position: start });
      } else if (upper === 'OR') {
        tokens.push({ kind: 'OR', text, position: start });
      } else if (upper === 'XOR') {
        tokens.push({ kind: 'XOR', text, position: start });
      } else if (upper === 'NOT') {
        tokens.push({ kind: 'NOT', text, position: start });
      } else {
        tokens.push({ kind: 'IDENT', text, position: start });
      }
      expectingOperand = false;
      continue;
    }

    // Single-character tokens
    switch (ch) {
      case '+':
        tokens.push({ kind: 'PLUS', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '-':
        tokens.push({ kind: 'MINUS', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '*':
        tokens.push({ kind: 'STAR', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '/':
        tokens.push({ kind: 'SLASH', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '^':
        tokens.push({ kind: 'CARET', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '&':
        tokens.push({ kind: 'AMP', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '|':
        tokens.push({ kind: 'PIPE', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '!':
        tokens.push({ kind: 'BANG', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '~':
      case '¬':
        tokens.push({ kind: 'TILDE', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '=':
        tokens.push({ kind: 'EQ', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '<':
        tokens.push({ kind: 'LT', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '>':
        tokens.push({ kind: 'GT', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '(':
        tokens.push({ kind: 'LPAREN', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case ')':
        tokens.push({ kind: 'RPAREN', text: ch, position: i });
        i += 1;
        expectingOperand = false;
        continue;
      case '.':
        tokens.push({ kind: 'DOT', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case ',':
        tokens.push({ kind: 'COMMA', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case ';':
        tokens.push({ kind: 'SEMI', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '↑':
        tokens.push({ kind: 'ARROW_UP', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      case '↓':
        tokens.push({ kind: 'ARROW_DOWN', text: ch, position: i });
        i += 1;
        expectingOperand = true;
        continue;
      default:
        throw new GrafcetExpressionSyntaxError(`Unexpected character '${ch}' at position ${i}`, i);
    }
  }

  tokens.push({ kind: 'EOF', text: '', position: n });
  return tokens;
}

class ExpressionParser {
  private tokens: Token[];
  private pos: number;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
    this.pos = 0;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]!;
  }

  private advance(): Token {
    const tok = this.peek();
    if (this.pos < this.tokens.length - 1) {
      this.pos += 1;
    }
    return tok;
  }

  private check(kind: TokenKind): boolean {
    return this.peek().kind === kind;
  }

  private expect(kind: TokenKind, message: string): Token {
    const tok = this.peek();
    if (tok.kind !== kind) {
      throw new GrafcetExpressionSyntaxError(`${message} (got '${tok.text || 'EOF'}') at position ${tok.position}`, tok.position);
    }
    return this.advance();
  }

  parseFull(): GrafcetExpr {
    if (this.check('EOF')) {
      throw new GrafcetExpressionSyntaxError('Empty GRAFCET expression', 0);
    }
    const expr = this.parseOr();
    if (this.check('SEMI')) {
      this.advance();
    }
    if (!this.check('EOF')) {
      const tok = this.peek();
      throw new GrafcetExpressionSyntaxError(`Unexpected token '${tok.text}' at position ${tok.position}`, tok.position);
    }
    return expr;
  }

  private parseOr(): GrafcetExpr {
    let left = this.parseXor();
    while (this.check('OR') || this.check('PIPE')) {
      this.advance();
      const right = this.parseXor();
      left = { kind: 'binary', op: 'OR', left, right };
    }
    return left;
  }

  private parseXor(): GrafcetExpr {
    let left = this.parseAnd();
    while (this.check('XOR') || this.check('CARET')) {
      this.advance();
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'XOR', left, right };
    }
    return left;
  }

  private parseAnd(): GrafcetExpr {
    let left = this.parseComparison();
    while (this.check('AND') || this.check('AMP')) {
      this.advance();
      const right = this.parseComparison();
      left = { kind: 'binary', op: 'AND', left, right };
    }
    return left;
  }

  private parseComparison(): GrafcetExpr {
    let left = this.parseAdditive();
    while (
      this.check('EQ') ||
      this.check('NEQ') ||
      this.check('LT') ||
      this.check('LTE') ||
      this.check('GT') ||
      this.check('GTE')
    ) {
      const opTok = this.advance();
      const right = this.parseAdditive();
      let op: 'EQ' | 'NEQ' | 'LT' | 'LTE' | 'GT' | 'GTE';
      switch (opTok.kind) {
        case 'EQ':
          op = 'EQ';
          break;
        case 'NEQ':
          op = 'NEQ';
          break;
        case 'LT':
          op = 'LT';
          break;
        case 'LTE':
          op = 'LTE';
          break;
        case 'GT':
          op = 'GT';
          break;
        case 'GTE':
          op = 'GTE';
          break;
        default:
          op = 'EQ';
      }
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(): GrafcetExpr {
    let left = this.parseMultiplicative();
    while (this.check('PLUS') || this.check('MINUS')) {
      const opTok = this.advance();
      const right = this.parseMultiplicative();
      const op = opTok.kind === 'PLUS' ? 'ADD' : 'SUB';
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): GrafcetExpr {
    let left = this.parseUnary();
    while (this.check('STAR') || this.check('SLASH')) {
      const opTok = this.advance();
      const right = this.parseUnary();
      const op = opTok.kind === 'STAR' ? 'MUL' : 'DIV';
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): GrafcetExpr {
    const tok = this.peek();

    // IEC 60848 time qualifier: t1/expr or t1/expr/t2
    if (tok.kind === 'DURATION') {
      this.advance();
      const delayOnMs = tok.value ?? 0;
      this.expect('SLASH', "Expected '/' after duration in GRAFCET time qualifier");
      const body = this.parseUnary();
      let delayOffMs: number | undefined;
      if (this.check('SLASH') && this.peek(1).kind === 'DURATION') {
        this.advance();
        const t2 = this.advance();
        delayOffMs = t2.value ?? 0;
      }
      return { kind: 'time_qualifier', delayOnMs, delayOffMs, body };
    }

    // Prefix NOT: NOT, !, ~, ¬, /
    if (tok.kind === 'NOT' || tok.kind === 'BANG' || tok.kind === 'TILDE' || tok.kind === 'SLASH') {
      this.advance();
      const operand = this.parseUnary();
      return { kind: 'unary', op: 'NOT', operand };
    }

    // Rising / falling edges
    if (tok.kind === 'ARROW_UP') {
      this.advance();
      const operand = this.parseUnary();
      return { kind: 'unary', op: 'RE', operand };
    }
    if (tok.kind === 'ARROW_DOWN') {
      this.advance();
      const operand = this.parseUnary();
      return { kind: 'unary', op: 'FE', operand };
    }

    // Numeric unary minus / plus
    if (tok.kind === 'MINUS') {
      this.advance();
      const operand = this.parseUnary();
      return { kind: 'unary', op: 'NEG', operand };
    }
    if (tok.kind === 'PLUS') {
      this.advance();
      return this.parseUnary();
    }

    // Function-style OR FluidSIM prefix-style edge detectors: RE(expr), RE expr, FE(expr), FE expr, P_TRIG(expr), N_TRIG(expr)
    if (tok.kind === 'IDENT') {
      const upper = tok.text.toUpperCase();
      if (upper === 'RE' || upper === 'P_TRIG' || upper === 'FE' || upper === 'N_TRIG') {
        const op: 'RE' | 'FE' = upper === 'RE' || upper === 'P_TRIG' ? 'RE' : 'FE';
        if (this.peek(1).kind === 'LPAREN') {
          this.advance();
          this.advance(); // consume '('
          const operand = this.parseOr();
          this.expect('RPAREN', "Expected ')' to close edge detector");
          return { kind: 'unary', op, operand };
        }
        const nextKind = this.peek(1).kind;
        if (
          nextKind === 'IDENT' ||
          nextKind === 'NOT' ||
          nextKind === 'BANG' ||
          nextKind === 'TILDE' ||
          nextKind === 'SLASH' ||
          nextKind === 'DURATION' ||
          nextKind === 'NUMBER'
        ) {
          this.advance();
          const operand = this.parseUnary();
          return { kind: 'unary', op, operand };
        }
      }
    }

    return this.parsePrimary();
  }

  private parsePrimary(): GrafcetExpr {
    const tok = this.peek();

    if (tok.kind === 'NUMBER') {
      this.advance();
      return { kind: 'literal', value: tok.value ?? 0, raw: tok.text };
    }

    if (tok.kind === 'IDENT') {
      this.advance();
      const upper = tok.text.toUpperCase();
      if (this.check('LPAREN')) {
        throw new GrafcetExpressionSyntaxError(`Unsupported function '${tok.text}' at position ${tok.position}`, tok.position);
      }
      if (upper === 'TRUE') {
        return { kind: 'literal', value: true, raw: tok.text };
      }
      if (upper === 'FALSE') {
        return { kind: 'literal', value: false, raw: tok.text };
      }
      let name = tok.text;
      while (this.check('DOT')) {
        this.advance();
        const member = this.expect('IDENT', 'Expected member name after \'.\'');
        name = `${name}.${member.text}`;
      }
      return { kind: 'identifier', name };
    }

    if (tok.kind === 'LPAREN') {
      this.advance();
      const expr = this.parseOr();
      this.expect('RPAREN', "Expected ')' to close parenthesized expression");
      return expr;
    }

    throw new GrafcetExpressionSyntaxError(
      `Unexpected token '${tok.text || 'EOF'}' at position ${tok.position}`,
      tok.position,
    );
  }
}

export function parseGrafcetExpression(source: string): GrafcetExpr {
  const tokens = tokenize(source);
  const parser = new ExpressionParser(tokens);
  return parser.parseFull();
}

export function validateGrafcetExpression(source: string): GrafcetValidationResult {
  try {
    const ast = parseGrafcetExpression(source);
    return { valid: true, errors: [], ast };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { valid: false, errors: [message] };
  }
}

function toBool(value: GrafcetValue): boolean {
  if (typeof value === 'boolean') return value;
  if (!Number.isFinite(value)) return false;
  return value !== 0;
}

function toNum(value: GrafcetValue): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  return value ? 1 : 0;
}

function resolveStepActive(stepNum: string, ctx: GrafcetEvalContext): boolean {
  const canonical = `X${stepNum}`;
  if (ctx.stepActive) {
    const direct = ctx.stepActive(canonical);
    if (direct !== undefined) return direct;
    const numeric = ctx.stepActive(stepNum);
    if (numeric !== undefined) return numeric;
    const sPrefix = ctx.stepActive(`S${stepNum}`);
    if (sPrefix !== undefined) return sPrefix;
  }
  if (ctx.steps) {
    if (canonical in ctx.steps) return Boolean(ctx.steps[canonical]);
    if (stepNum in ctx.steps) return Boolean(ctx.steps[stepNum]);
    const sKey = `S${stepNum}`;
    if (sKey in ctx.steps) return Boolean(ctx.steps[sKey]);
  }
  return false;
}

function resolveStepTimeS(stepNum: string, ctx: GrafcetEvalContext): number {
  const canonical = `X${stepNum}`;
  if (ctx.stepTimeS) {
    const direct = ctx.stepTimeS(canonical);
    if (direct !== undefined) return direct;
    const numeric = ctx.stepTimeS(stepNum);
    if (numeric !== undefined) return numeric;
    const sPrefix = ctx.stepTimeS(`S${stepNum}`);
    if (sPrefix !== undefined) return sPrefix;
  }
  if (ctx.stepTimes) {
    if (canonical in ctx.stepTimes) return ctx.stepTimes[canonical] ?? 0;
    if (stepNum in ctx.stepTimes) return ctx.stepTimes[stepNum] ?? 0;
    const sKey = `S${stepNum}`;
    if (sKey in ctx.stepTimes) return ctx.stepTimes[sKey] ?? 0;
  }
  return 0;
}

function resolveIdentifierValue(name: string, ctx: GrafcetEvalContext): GrafcetValue {
  // Qualified partial-GRAFCET step timer e.g. G1_Auto.X8.t
  const qualTimeMatch = /^([A-Za-z0-9_]+)\.[xX](\d+)\.t$/i.exec(name);
  if (qualTimeMatch) {
    const qualKey = `${qualTimeMatch[1]!}.X${qualTimeMatch[2]!}`;
    const active = ctx.stepActive?.(qualKey) ?? resolveStepActive(qualTimeMatch[2]!, ctx);
    if (active) {
      return ctx.stepTimeS?.(qualKey) ?? resolveStepTimeS(qualTimeMatch[2]!, ctx);
    }
    return 0;
  }

  // Qualified partial-GRAFCET step state e.g. G1_Auto.X8
  const qualStepMatch = /^([A-Za-z0-9_]+)\.[xX](\d+)$/i.exec(name);
  if (qualStepMatch) {
    const qualKey = `${qualStepMatch[1]!}.X${qualStepMatch[2]!}`;
    const direct = ctx.stepActive?.(qualKey);
    if (direct !== undefined) return direct;
    return resolveStepActive(qualStepMatch[2]!, ctx);
  }

  const timeMatch = STEP_TIME_RE.exec(name);
  if (timeMatch) {
    const stepNum = timeMatch[1]!;
    if (resolveStepActive(stepNum, ctx)) {
      return resolveStepTimeS(stepNum, ctx);
    }
    return 0;
  }

  const stepMatch = STEP_ACTIVE_RE.exec(name);
  if (stepMatch) {
    return resolveStepActive(stepMatch[1]!, ctx);
  }

  if (ctx.variables && Object.prototype.hasOwnProperty.call(ctx.variables, name)) {
    return ctx.variables[name]!;
  }
  if (ctx.inputs && Object.prototype.hasOwnProperty.call(ctx.inputs, name)) {
    return ctx.inputs[name]!;
  }
  return false;
}

function edgeKey(ctx: GrafcetEvalContext, path: string): string {
  return `${ctx.scopeKey ?? ''}|e:${path}`;
}

function timerKey(ctx: GrafcetEvalContext, path: string): string {
  return `${ctx.scopeKey ?? ''}|t:${path}`;
}

function makePath(parent: string, child: string): string {
  return `${parent}.${child}`;
}

function evaluateNode(node: GrafcetExpr, ctx: GrafcetEvalContext, path: string): GrafcetValue {
  switch (node.kind) {
    case 'literal':
      return node.value;

    case 'identifier':
      return resolveIdentifierValue(node.name, ctx);

    case 'unary': {
      const childPath = makePath(path, '0');
      switch (node.op) {
        case 'NOT': {
          const val = evaluateNode(node.operand, ctx, childPath);
          return !toBool(val);
        }
        case 'NEG': {
          const val = evaluateNode(node.operand, ctx, childPath);
          return -toNum(val);
        }
        case 'RE': {
          const curr = toBool(evaluateNode(node.operand, ctx, childPath));
          const key = edgeKey(ctx, path);
          const prev = ctx.edgePrev?.has(key)
            ? Boolean(ctx.edgePrev.get(key))
            : ctx.edgeState?.has(key)
              ? Boolean(ctx.edgeState.get(key))
              : false;
          ctx.edgeState?.set(key, curr);
          return curr && !prev;
        }
        case 'FE': {
          const curr = toBool(evaluateNode(node.operand, ctx, childPath));
          const key = edgeKey(ctx, path);
          const prev = ctx.edgePrev?.has(key)
            ? Boolean(ctx.edgePrev.get(key))
            : ctx.edgeState?.has(key)
              ? Boolean(ctx.edgeState.get(key))
              : false;
          ctx.edgeState?.set(key, curr);
          return !curr && prev;
        }
      }
      return false;
    }

    case 'binary': {
      const leftPath = makePath(path, '0');
      const rightPath = makePath(path, '1');
      // Always evaluate both operands so stateful RE/FE/time qualifiers advance consistently.
      const leftVal = evaluateNode(node.left, ctx, leftPath);
      const rightVal = evaluateNode(node.right, ctx, rightPath);

      switch (node.op) {
        case 'OR':
          return toBool(leftVal) || toBool(rightVal);
        case 'XOR':
          return toBool(leftVal) !== toBool(rightVal);
        case 'AND':
          return toBool(leftVal) && toBool(rightVal);
        case 'ADD':
          if (typeof leftVal === 'boolean' && typeof rightVal === 'boolean') {
            return leftVal || rightVal;
          }
          return toNum(leftVal) + toNum(rightVal);
        case 'SUB':
          return toNum(leftVal) - toNum(rightVal);
        case 'MUL':
          if (typeof leftVal === 'boolean' && typeof rightVal === 'boolean') {
            return leftVal && rightVal;
          }
          return toNum(leftVal) * toNum(rightVal);
        case 'DIV': {
          const divisor = toNum(rightVal);
          return divisor === 0 ? 0 : toNum(leftVal) / divisor;
        }
        case 'EQ':
          if (typeof leftVal === 'boolean' && typeof rightVal === 'boolean') {
            return leftVal === rightVal;
          }
          return toNum(leftVal) === toNum(rightVal);
        case 'NEQ':
          if (typeof leftVal === 'boolean' && typeof rightVal === 'boolean') {
            return leftVal !== rightVal;
          }
          return toNum(leftVal) !== toNum(rightVal);
        case 'LT':
          return toNum(leftVal) < toNum(rightVal);
        case 'LTE':
          return toNum(leftVal) <= toNum(rightVal);
        case 'GT':
          return toNum(leftVal) > toNum(rightVal);
        case 'GTE':
          return toNum(leftVal) >= toNum(rightVal);
      }
      return false;
    }

    case 'time_qualifier': {
      const subVal = evaluateNode(node.body, ctx, makePath(path, '0'));
      const subBool = toBool(subVal);
      const delayOnS = Math.max(0, node.delayOnMs) / 1000;
      const delayOffS = node.delayOffMs !== undefined ? Math.max(0, node.delayOffMs) / 1000 : 0;
      const dtS = Math.max(0, ctx.dtS ?? 0);

      if (delayOnS <= 0 && delayOffS <= 0) {
        return subBool;
      }

      const key = timerKey(ctx, path);
      let state: GrafcetTimeState;
      if (ctx.timeState) {
        const existing = ctx.timeState.get(key);
        if (existing) {
          state = existing;
        } else {
          state = { subValue: false, onElapsedS: 0, offElapsedS: 0, phase: 'idle' };
          ctx.timeState.set(key, state);
        }
      } else {
        state = { subValue: subBool, onElapsedS: subBool ? dtS : 0, offElapsedS: 0, phase: subBool && dtS >= delayOnS ? 'active' : subBool ? 'delaying_on' : 'idle' };
        if (delayOnS <= 0 && subBool) {
          state.phase = 'active';
        }
        return state.phase === 'active';
      }

      state.subValue = subBool;

      if (subBool) {
        state.offElapsedS = 0;
        if (state.phase === 'active') {
          return true;
        }
        if (state.phase === 'delaying_off') {
          state.phase = 'active';
          return true;
        }
        // idle or delaying_on
        state.onElapsedS += dtS;
        if (state.onElapsedS >= delayOnS - 1e-12) {
          state.phase = 'active';
          return true;
        }
        state.phase = 'delaying_on';
        return false;
      }

      // subBool is false
      state.onElapsedS = 0;
      if (state.phase === 'active') {
        if (delayOffS <= 0) {
          state.phase = 'idle';
          state.offElapsedS = 0;
          return false;
        }
        state.offElapsedS += dtS;
        if (state.offElapsedS >= delayOffS - 1e-12) {
          state.phase = 'idle';
          state.offElapsedS = 0;
          return false;
        }
        state.phase = 'delaying_off';
        return true;
      }

      if (state.phase === 'delaying_off') {
        state.offElapsedS += dtS;
        if (state.offElapsedS >= delayOffS - 1e-12) {
          state.phase = 'idle';
          state.offElapsedS = 0;
          return false;
        }
        return true;
      }

      // idle or delaying_on -> input dropped before on-delay completed
      state.phase = 'idle';
      state.onElapsedS = 0;
      state.offElapsedS = 0;
      return false;
    }
  }
}

export function evaluateGrafcetBoolean(expr: GrafcetExpr | string, context: GrafcetEvalContext): boolean {
  const ast = typeof expr === 'string' ? parseGrafcetExpression(expr) : expr;
  return toBool(evaluateNode(ast, context, '0'));
}

export function evaluateGrafcetAssignment(source: string, context: GrafcetEvalContext): GrafcetAssignmentResult {
  try {
    const tokens = tokenize(source).filter((t) => t.kind !== 'SEMI');
    if (tokens.length <= 1) {
      return { ok: false, error: 'Empty GRAFCET assignment expression' };
    }

    // Locate top-level assignment operator: either ':=' anywhere, or standalone '=' at depth 0.
    let assignIdx = -1;
    let depth = 0;
    for (let i = 0; i < tokens.length - 1; i += 1) {
      const t = tokens[i]!;
      if (t.kind === 'LPAREN') {
        depth += 1;
      } else if (t.kind === 'RPAREN') {
        depth = Math.max(0, depth - 1);
      } else if (t.kind === 'ASSIGN') {
        assignIdx = i;
        break;
      }
    }

    if (assignIdx === -1) {
      // Fallback: standalone '=' at top level where left side is a single identifier
      depth = 0;
      for (let i = 0; i < tokens.length - 1; i += 1) {
        const t = tokens[i]!;
        if (t.kind === 'LPAREN') {
          depth += 1;
        } else if (t.kind === 'RPAREN') {
          depth = Math.max(0, depth - 1);
        } else if (t.kind === 'EQ' && depth === 0) {
          assignIdx = i;
          break;
        }
      }
    }

    if (assignIdx <= 0) {
      return { ok: false, error: 'Missing assignment operator (:= or =)' };
    }

    const lhsTokens = tokens.slice(0, assignIdx);
    const lhsParser = new ExpressionParser([...lhsTokens, { kind: 'EOF', text: '', position: source.length }]);
    const lhsExpr = lhsParser.parseFull();
    if (lhsExpr.kind !== 'identifier') {
      return { ok: false, error: 'Assignment target must be a variable identifier' };
    }

    const rhsTokens = tokens.slice(assignIdx + 1);
    if (rhsTokens.length === 0 || rhsTokens[0]!.kind === 'EOF') {
      return { ok: false, error: 'Missing right-hand expression in assignment' };
    }
    const rhsParser = new ExpressionParser(rhsTokens);
    const rhsExpr = rhsParser.parseFull();

    const value = evaluateNode(rhsExpr, context, '0');
    context.variables[lhsExpr.name] = value;

    return { ok: true, target: lhsExpr.name, value };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Helper to create a fresh stateful evaluation context for standalone expression usage. */
export function createGrafcetEvalContext(
  overrides: Partial<Omit<GrafcetEvalContext, 'variables'>> & { variables?: Record<string, GrafcetValue> } = {},
): GrafcetEvalContext {
  return {
    ...overrides,
    variables: overrides.variables ?? {},
    inputs: overrides.inputs ?? {},
    edgeState: overrides.edgeState ?? new Map<string, boolean>(),
    timeState: overrides.timeState ?? new Map<string, GrafcetTimeState>(),
  };
}
