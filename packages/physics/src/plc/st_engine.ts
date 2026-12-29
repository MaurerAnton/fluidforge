// SPDX-License-Identifier: AGPL-3.0-only
// IEC 61131-3 Structured Text (ST) compiler and deterministic virtual machine.

import type { PlcRuntimeState } from '../../../core/src/types.ts';

export type StValue = boolean | number;

export type StVarType = 'BOOL' | 'INT' | 'DINT' | 'REAL' | 'TIME';

export type StFbType =
  | 'TON'
  | 'TOF'
  | 'TP'
  | 'CTU'
  | 'CTD'
  | 'R_TRIG'
  | 'F_TRIG'
  | 'SR'
  | 'RS';

export type StDeclaredType = StVarType | StFbType;

export interface StSyntaxError {
  line: number;
  column: number;
  message: string;
}

export interface StCompileResult {
  ok: boolean;
  errors: StSyntaxError[];
  programName: string;
  variableNames: string[];
  fbInstances: Array<{ name: string; fbType: StFbType }>;
}

export interface StVariableDecl {
  name: string;
  section: 'VAR' | 'VAR_INPUT' | 'VAR_OUTPUT' | 'VAR_IN_OUT' | 'VAR_TEMP';
  type: StVarType;
  initExpr?: StExpr;
  line: number;
}

export interface StFbDecl {
  name: string;
  fbType: StFbType;
  line: number;
}

export const MAX_LOOP_ITERATIONS = 10_000;

const VAR_TYPES = new Set<string>(['BOOL', 'INT', 'DINT', 'REAL', 'TIME']);
const FB_TYPES = new Set<string>([
  'TON',
  'TOF',
  'TP',
  'CTU',
  'CTD',
  'R_TRIG',
  'F_TRIG',
  'SR',
  'RS',
]);

const BUILTIN_FUNCS = new Set<string>([
  'ABS',
  'MIN',
  'MAX',
  'LIMIT',
  'SEL',
  'MUX',
  'SQRT',
  'SIN',
  'COS',
  'MOD',
  'INT_TO_REAL',
  'REAL_TO_INT',
  'NOT',
  'AND',
  'OR',
  'XOR',
]);

// ---------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------

type TokenKind =
  | 'ident'
  | 'number'
  | 'time'
  | 'keyword'
  | 'op'
  | 'punct'
  | 'eof';

interface Token {
  kind: TokenKind;
  text: string;
  upper: string;
  value?: number;
  line: number;
  column: number;
}

const KEYWORDS = new Set<string>([
  'PROGRAM',
  'END_PROGRAM',
  'VAR',
  'VAR_INPUT',
  'VAR_OUTPUT',
  'VAR_IN_OUT',
  'VAR_TEMP',
  'END_VAR',
  'BOOL',
  'INT',
  'DINT',
  'REAL',
  'TIME',
  'TON',
  'TOF',
  'TP',
  'CTU',
  'CTD',
  'R_TRIG',
  'F_TRIG',
  'SR',
  'RS',
  'IF',
  'THEN',
  'ELSIF',
  'ELSE',
  'END_IF',
  'CASE',
  'OF',
  'END_CASE',
  'FOR',
  'TO',
  'BY',
  'DO',
  'END_FOR',
  'WHILE',
  'END_WHILE',
  'REPEAT',
  'UNTIL',
  'END_REPEAT',
  'EXIT',
  'RETURN',
  'TRUE',
  'FALSE',
  'AND',
  'OR',
  'XOR',
  'NOT',
  'MOD',
]);

const TIME_UNIT_FACTORS: Record<string, number> = {
  d: 86_400_000,
  h: 3_600_000,
  m: 60_000,
  s: 1_000,
  ms: 1,
  us: 0.001,
  ns: 0.000001,
};

function parseTimeLiteralMs(raw: string): { value?: number; error?: string } {
  const hashIdx = raw.indexOf('#');
  const body = raw.slice(hashIdx + 1);
  if (body.length === 0) {
    return { error: `Invalid TIME literal '${raw}': missing duration` };
  }
  let index = 0;
  let totalMs = 0;
  let segments = 0;
  while (index < body.length) {
    const numStart = index;
    let hasDigit = false;
    let hasDot = false;
    while (index < body.length) {
      const ch = body[index]!;
      if (ch >= '0' && ch <= '9') {
        hasDigit = true;
        index++;
      } else if (ch === '.' && !hasDot) {
        hasDot = true;
        index++;
      } else {
        break;
      }
    }
    if (!hasDigit) {
      return { error: `Invalid TIME literal '${raw}': expected number at position ${numStart}` };
    }
    const numText = body.slice(numStart, index);
    const unitStart = index;
    while (index < body.length && /[A-Za-z_]/.test(body[index]!)) {
      index++;
    }
    const unit = body.slice(unitStart, index).toLowerCase();
    if (!unit) {
      return { error: `Invalid TIME literal '${raw}': missing time unit` };
    }
    const factor = TIME_UNIT_FACTORS[unit];
    if (factor === undefined) {
      return { error: `Invalid TIME literal '${raw}': unknown unit '${unit}'` };
    }
    const amount = Number(numText);
    if (!Number.isFinite(amount)) {
      return { error: `Invalid TIME literal '${raw}': invalid number '${numText}'` };
    }
    totalMs += amount * factor;
    segments++;
  }
  if (segments === 0) {
    return { error: `Invalid TIME literal '${raw}'` };
  }
  return { value: totalMs };
}

function tokenize(source: string, errors: StSyntaxError[]): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const len = source.length;

  const advance = (): string => {
    const ch = source[i]!;
    i++;
    if (ch === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
    return ch;
  };

  while (i < len) {
    const ch = source[i]!;

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advance();
      continue;
    }

    // Line comment //
    if (ch === '/' && source[i + 1] === '/') {
      while (i < len && source[i] !== '\n') {
        advance();
      }
      continue;
    }

    // Block comment (* ... *)
    if (ch === '(' && source[i + 1] === '*') {
      const startLine = line;
      const startCol = col;
      advance();
      advance();
      let closed = false;
      while (i < len) {
        if (source[i] === '*' && source[i + 1] === ')') {
          advance();
          advance();
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        errors.push({
          line: startLine,
          column: startCol,
          message: 'Unterminated block comment (* ... *)',
        });
      }
      continue;
    }

    const startLine = line;
    const startCol = col;

    // Time literals: T#... or TIME#...
    if (
      (ch === 'T' || ch === 't' || (ch === 'T' && source.slice(i, i + 5).toUpperCase() === 'TIME#')) &&
      (source.slice(i, i + 2).toLowerCase() === 't#' ||
        source.slice(i, i + 5).toLowerCase() === 'time#')
    ) {
      const prefixLen =
        source.slice(i, i + 5).toLowerCase() === 'time#' ? 5 : 2;
      let raw = '';
      for (let k = 0; k < prefixLen; k++) {
        raw += advance();
      }
      while (i < len && /[0-9.a-zA-Z_]/.test(source[i]!)) {
        raw += advance();
      }
      const parsed = parseTimeLiteralMs(raw);
      if (parsed.error !== undefined) {
        errors.push({ line: startLine, column: startCol, message: parsed.error });
        tokens.push({
          kind: 'time',
          text: raw,
          upper: raw.toUpperCase(),
          value: 0,
          line: startLine,
          column: startCol,
        });
      } else {
        tokens.push({
          kind: 'time',
          text: raw,
          upper: raw.toUpperCase(),
          value: parsed.value ?? 0,
          line: startLine,
          column: startCol,
        });
      }
      continue;
    }

    // Number literal
    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' &&
        source[i + 1] !== undefined &&
        source[i + 1] !== '.' &&
        source[i + 1]! >= '0' &&
        source[i + 1]! <= '9')
    ) {
      let raw = '';
      let hasDot = false;
      while (i < len) {
        const c = source[i]!;
        if (c >= '0' && c <= '9') {
          raw += advance();
        } else if (c === '.' && !hasDot && source[i + 1] !== '.') {
          hasDot = true;
          raw += advance();
        } else {
          break;
        }
      }
      if (i < len && (source[i] === 'e' || source[i] === 'E')) {
        raw += advance();
        if (i < len && (source[i] === '+' || source[i] === '-')) {
          raw += advance();
        }
        while (i < len && source[i]! >= '0' && source[i]! <= '9') {
          raw += advance();
        }
      }
      const numVal = Number(raw);
      if (!Number.isFinite(numVal)) {
        errors.push({
          line: startLine,
          column: startCol,
          message: `Invalid numeric literal '${raw}'`,
        });
      }
      tokens.push({
        kind: 'number',
        text: raw,
        upper: raw,
        value: Number.isFinite(numVal) ? numVal : 0,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Identifier or keyword
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      let raw = '';
      while (i < len) {
        const c = source[i]!;
        if (
          (c >= 'A' && c <= 'Z') ||
          (c >= 'a' && c <= 'z') ||
          (c >= '0' && c <= '9') ||
          c === '_'
        ) {
          raw += advance();
        } else {
          break;
        }
      }
      const upper = raw.toUpperCase();
      if (KEYWORDS.has(upper)) {
        tokens.push({
          kind: 'keyword',
          text: raw,
          upper,
          line: startLine,
          column: startCol,
        });
      } else {
        tokens.push({
          kind: 'ident',
          text: raw,
          upper,
          line: startLine,
          column: startCol,
        });
      }
      continue;
    }

    // Two-character operators
    const two = source.slice(i, i + 2);
    if (two === ':=' || two === '<>' || two === '<=' || two === '>=' || two === '**' || two === '..') {
      advance();
      advance();
      tokens.push({
        kind: two === '..' ? 'punct' : 'op',
        text: two,
        upper: two,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Single-character operators and punctuation
    if ('+-*/=<>'.includes(ch)) {
      advance();
      tokens.push({
        kind: 'op',
        text: ch,
        upper: ch,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    if ('();,:.'.includes(ch)) {
      advance();
      tokens.push({
        kind: 'punct',
        text: ch,
        upper: ch,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    errors.push({
      line: startLine,
      column: startCol,
      message: `Unexpected character '${ch}'`,
    });
    advance();
  }

  tokens.push({
    kind: 'eof',
    text: '',
    upper: '',
    line,
    column: col,
  });

  return tokens;
}

// ---------------------------------------------------------------------------
// AST
// ---------------------------------------------------------------------------

export type StBinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | 'MOD'
  | '**'
  | '='
  | '<>'
  | '<'
  | '<='
  | '>'
  | '>='
  | 'AND'
  | 'OR'
  | 'XOR';

export type StUnaryOp = '-' | '+' | 'NOT';

export type StExpr =
  | { kind: 'BoolLit'; value: boolean }
  | { kind: 'NumLit'; value: number }
  | { kind: 'TimeLit'; valueMs: number }
  | { kind: 'VarRef'; name: string }
  | { kind: 'MemberRef'; object: string; member: string }
  | { kind: 'Unary'; op: StUnaryOp; operand: StExpr }
  | { kind: 'Binary'; op: StBinaryOp; left: StExpr; right: StExpr }
  | { kind: 'Call'; name: string; args: StExpr[] };

export interface StAssignStmt {
  kind: 'Assign';
  target: string;
  targetMember?: string;
  value: StExpr;
  line: number;
}

export interface StFbCallStmt {
  kind: 'FbCall';
  instance: string;
  args: Array<{ name: string; value: StExpr }>;
  line: number;
}

export interface StIfStmt {
  kind: 'If';
  branches: Array<{ cond: StExpr; body: StStmt[] }>;
  elseBody: StStmt[];
  line: number;
}

export interface StCaseLabel {
  low: number;
  high: number;
  isBool?: boolean;
}

export interface StCaseBranch {
  labels: StCaseLabel[];
  body: StStmt[];
}

export interface StCaseStmt {
  kind: 'Case';
  expr: StExpr;
  branches: StCaseBranch[];
  elseBody: StStmt[];
  line: number;
}

export interface StForStmt {
  kind: 'For';
  variable: string;
  start: StExpr;
  end: StExpr;
  by?: StExpr;
  body: StStmt[];
  line: number;
}

export interface StWhileStmt {
  kind: 'While';
  cond: StExpr;
  body: StStmt[];
  line: number;
}

export interface StRepeatStmt {
  kind: 'Repeat';
  body: StStmt[];
  until: StExpr;
  line: number;
}

export interface StExitStmt {
  kind: 'Exit';
  line: number;
}

export interface StReturnStmt {
  kind: 'Return';
  line: number;
}

export type StStmt =
  | StAssignStmt
  | StFbCallStmt
  | StIfStmt
  | StCaseStmt
  | StForStmt
  | StWhileStmt
  | StRepeatStmt
  | StExitStmt
  | StReturnStmt;

export interface StProgramNode {
  programName: string;
  declarations: StVariableDecl[];
  fbDeclarations: StFbDecl[];
  statements: StStmt[];
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

class Parser {
  private readonly tokens: Token[];
  private readonly errors: StSyntaxError[];
  private pos = 0;

  constructor(tokens: Token[], errors: StSyntaxError[]) {
    this.tokens = tokens;
    this.errors = errors;
  }

  private peek(offset = 0): Token {
    const idx = Math.min(this.pos + offset, this.tokens.length - 1);
    return this.tokens[idx]!;
  }

  private next(): Token {
    const tok = this.peek();
    if (tok.kind !== 'eof') {
      this.pos++;
    }
    return tok;
  }

  private atEnd(): boolean {
    return this.peek().kind === 'eof';
  }

  private matchKeyword(kw: string): boolean {
    const tok = this.peek();
    if (tok.kind === 'keyword' && tok.upper === kw) {
      this.next();
      return true;
    }
    return false;
  }

  private matchPunct(p: string): boolean {
    const tok = this.peek();
    if (tok.kind === 'punct' && tok.text === p) {
      this.next();
      return true;
    }
    return false;
  }

  private matchOp(op: string): boolean {
    const tok = this.peek();
    if (tok.kind === 'op' && tok.text === op) {
      this.next();
      return true;
    }
    return false;
  }

  private expectKeyword(kw: string): boolean {
    if (this.matchKeyword(kw)) return true;
    const tok = this.peek();
    this.errors.push({
      line: tok.line,
      column: tok.column,
      message: `Expected keyword '${kw}', found '${tok.text || 'EOF'}'`,
    });
    return false;
  }

  private expectPunct(p: string): boolean {
    if (this.matchPunct(p)) return true;
    const tok = this.peek();
    this.errors.push({
      line: tok.line,
      column: tok.column,
      message: `Expected '${p}', found '${tok.text || 'EOF'}'`,
    });
    return false;
  }

  private expectIdent(what = 'identifier'): Token | undefined {
    const tok = this.peek();
    if (tok.kind === 'ident') {
      return this.next();
    }
    this.errors.push({
      line: tok.line,
      column: tok.column,
      message: `Expected ${what}, found '${tok.text || 'EOF'}'`,
    });
    return undefined;
  }

  parseProgram(errors: StSyntaxError[]): StProgramNode {
    const startIdx = this.pos;
    let programName = 'MAIN';
    const declarations: StVariableDecl[] = [];
    const fbDeclarations: StFbDecl[] = [];
    const statements: StStmt[] = [];

    if (this.matchKeyword('PROGRAM')) {
      const nameTok = this.expectIdent('program name');
      if (nameTok) {
        programName = nameTok.text;
      }
      this.matchPunct(';');
    }

    // Variable & function block declaration blocks
    while (!this.atEnd() && this.isVarSectionKeyword(this.peek())) {
      this.parseVarBlock(declarations, fbDeclarations);
    }

    // Body statements
    while (!this.atEnd() && !(this.peek().kind === 'keyword' && this.peek().upper === 'END_PROGRAM')) {
      const stmt = this.parseStatement(errors);
      if (stmt) {
        statements.push(stmt);
      } else {
        // Guard against infinite loop on unrecognized token
        if (this.pos === startIdx || this.tokens[this.pos]?.kind !== 'eof') {
          const prevPos = this.pos;
          this.next();
          if (this.pos === prevPos && !this.atEnd()) {
            break;
          }
          if (this.atEnd()) break;
        }
      }
    }

    if (programName !== 'MAIN') {
      if (this.matchKeyword('END_PROGRAM')) {
        this.matchPunct(';');
      } else {
        const tok = this.peek();
        this.errors.push({
          line: tok.line,
          column: tok.column,
          message: `Expected 'END_PROGRAM' to close PROGRAM ${programName}`,
        });
      }
    } else if (this.peek().kind === 'keyword' && this.peek().upper === 'END_PROGRAM') {
      this.next();
      this.matchPunct(';');
    }

    if (!this.atEnd()) {
      const tok = this.peek();
      this.errors.push({
        line: tok.line,
        column: tok.column,
        message: `Unexpected token '${tok.text}' after end of program`,
      });
    }

    return { programName, declarations, fbDeclarations, statements };
  }

  private isVarSectionKeyword(tok: Token): boolean {
    return (
      tok.kind === 'keyword' &&
      (tok.upper === 'VAR' ||
        tok.upper === 'VAR_INPUT' ||
        tok.upper === 'VAR_OUTPUT' ||
        tok.upper === 'VAR_IN_OUT' ||
        tok.upper === 'VAR_TEMP')
    );
  }

  private parseVarBlock(declarations: StVariableDecl[], fbDeclarations: StFbDecl[]): void {
    const sectionTok = this.next();
    const section = sectionTok.upper as StVariableDecl['section'];

    while (!this.atEnd() && !(this.peek().kind === 'keyword' && this.peek().upper === 'END_VAR')) {
      const firstTok = this.expectIdent('variable name');
      if (!firstTok) {
        // Skip to avoid infinite loop
        this.next();
        continue;
      }
      const names: Token[] = [firstTok];
      while (this.matchPunct(',')) {
        const more = this.expectIdent('variable name');
        if (more) names.push(more);
      }

      if (!this.expectPunct(':')) {
        this.recoverToSemicolonOrEndVar();
        continue;
      }

      const typeTok = this.peek();
      if (
        typeTok.kind !== 'keyword' ||
        (!VAR_TYPES.has(typeTok.upper) && !FB_TYPES.has(typeTok.upper))
      ) {
        this.errors.push({
          line: typeTok.line,
          column: typeTok.column,
          message: `Unknown type '${typeTok.text || 'EOF'}'`,
        });
        this.recoverToSemicolonOrEndVar();
        continue;
      }
      this.next();
      const typeName = typeTok.upper;

      let initExpr: StExpr | undefined;
      if (this.matchOp(':=')) {
        initExpr = this.parseExpression();
      }

      if (!this.matchPunct(';')) {
        const tok = this.peek();
        this.errors.push({
          line: tok.line,
          column: tok.column,
          message: `Expected ';' after declaration, found '${tok.text || 'EOF'}'`,
        });
      }

      if (FB_TYPES.has(typeName)) {
        const fbType = typeName as StFbType;
        for (const n of names) {
          fbDeclarations.push({ name: n.text, fbType, line: n.line });
        }
      } else {
        const varType = typeName as StVarType;
        for (const n of names) {
          declarations.push({
            name: n.text,
            section,
            type: varType,
            initExpr: n === firstTok ? initExpr : undefined,
            line: n.line,
          });
        }
      }
    }

    if (!this.expectKeyword('END_VAR')) {
      // Skip token if missing END_VAR
      if (!this.atEnd()) this.next();
    }
    this.matchPunct(';');
  }

  private recoverToSemicolonOrEndVar(): void {
    while (!this.atEnd()) {
      const tok = this.peek();
      if (tok.kind === 'punct' && tok.text === ';') {
        this.next();
        return;
      }
      if (tok.kind === 'keyword' && tok.upper === 'END_VAR') {
        return;
      }
      this.next();
    }
  }

  private parseStatement(errors: StSyntaxError[]): StStmt | undefined {
    const tok = this.peek();

    // Empty statement
    if (this.matchPunct(';')) {
      return undefined;
    }

    if (tok.kind === 'keyword') {
      switch (tok.upper) {
        case 'IF':
          return this.parseIfStatement(errors);
        case 'CASE':
          return this.parseCaseStatement(errors);
        case 'FOR':
          return this.parseForStatement(errors);
        case 'WHILE':
          return this.parseWhileStatement(errors);
        case 'REPEAT':
          return this.parseRepeatStatement(errors);
        case 'EXIT': {
          const t = this.next();
          if (!this.matchPunct(';')) {
            const nextTok = this.peek();
            this.errors.push({
              line: nextTok.line,
              column: nextTok.column,
              message: `Expected ';' after EXIT, found '${nextTok.text || 'EOF'}'`,
            });
          }
          return { kind: 'Exit', line: t.line };
        }
        case 'RETURN': {
          const t = this.next();
          if (!this.matchPunct(';')) {
            const nextTok = this.peek();
            this.errors.push({
              line: nextTok.line,
              column: nextTok.column,
              message: `Expected ';' after RETURN, found '${nextTok.text || 'EOF'}'`,
            });
          }
          return { kind: 'Return', line: t.line };
        }
        default:
          this.errors.push({
            line: tok.line,
            column: tok.column,
            message: `Unexpected keyword '${tok.text}' where a statement was expected`,
          });
          return undefined;
      }
    }

    if (tok.kind === 'ident') {
      // Assignment or function block call
      const ident = this.next();

      if (this.matchOp(':=')) {
        const value = this.parseExpression();
        if (!this.matchPunct(';')) {
          const nextTok = this.peek();
          this.errors.push({
            line: nextTok.line,
            column: nextTok.column,
            message: `Expected ';' after assignment, found '${nextTok.text || 'EOF'}'`,
          });
        }
        return {
          kind: 'Assign',
          target: ident.text,
          value,
          line: ident.line,
        };
      }

      if (this.matchPunct('.')) {
        const member = this.expectIdent('member name');
        if (!this.matchOp(':=')) {
          const nextTok = this.peek();
          this.errors.push({
            line: nextTok.line,
            column: nextTok.column,
            message: `Expected ':=' after '${ident.text}.${member?.text ?? ''}', found '${nextTok.text || 'EOF'}'`,
          });
        }
        const value = this.parseExpression();
        if (!this.matchPunct(';')) {
          const nextTok = this.peek();
          this.errors.push({
            line: nextTok.line,
            column: nextTok.column,
            message: `Expected ';' after assignment, found '${nextTok.text || 'EOF'}'`,
          });
        }
        return {
          kind: 'Assign',
          target: ident.text,
          targetMember: member?.text,
          value,
          line: ident.line,
        };
      }

      if (this.matchPunct('(')) {
        const args: Array<{ name: string; value: StExpr }> = [];
        if (!this.matchPunct(')')) {
          do {
            const argName = this.expectIdent('function block input name');
            if (!this.expectOp(':=')) {
              // Recover inside parens
              while (!this.atEnd() && !(this.peek().kind === 'punct' && (this.peek().text === ',' || this.peek().text === ')'))) {
                this.next();
              }
            } else if (argName) {
              const argVal = this.parseExpression();
              args.push({ name: argName.text, value: argVal });
            }
          } while (this.matchPunct(','));
          this.expectPunct(')');
        }
        if (!this.matchPunct(';')) {
          const nextTok = this.peek();
          this.errors.push({
            line: nextTok.line,
            column: nextTok.column,
            message: `Expected ';' after function block call, found '${nextTok.text || 'EOF'}'`,
          });
        }
        return {
          kind: 'FbCall',
          instance: ident.text,
          args,
          line: ident.line,
        };
      }

      this.errors.push({
        line: tok.line,
        column: tok.column,
        message: `Unexpected identifier '${ident.text}' without assignment or call`,
      });
      return undefined;
    }

    this.errors.push({
      line: tok.line,
      column: tok.column,
      message: `Unexpected token '${tok.text || 'EOF'}'`,
    });
    return undefined;
  }

  private expectOp(op: string): boolean {
    if (this.matchOp(op)) return true;
    const tok = this.peek();
    this.errors.push({
      line: tok.line,
      column: tok.column,
      message: `Expected '${op}', found '${tok.text || 'EOF'}'`,
    });
    return false;
  }

  private parseIfStatement(errors: StSyntaxError[]): StIfStmt {
    const start = this.next(); // IF
    const branches: Array<{ cond: StExpr; body: StStmt[] }> = [];

    const cond = this.parseExpression();
    this.expectKeyword('THEN');
    const body = this.parseStatementList(
      errors,
      (t) =>
        t.kind === 'keyword' &&
        (t.upper === 'ELSIF' || t.upper === 'ELSE' || t.upper === 'END_IF'),
    );
    branches.push({ cond, body });

    while (this.matchKeyword('ELSIF')) {
      const elsifCond = this.parseExpression();
      this.expectKeyword('THEN');
      const elsifBody = this.parseStatementList(
        errors,
        (t) =>
          t.kind === 'keyword' &&
          (t.upper === 'ELSIF' || t.upper === 'ELSE' || t.upper === 'END_IF'),
      );
      branches.push({ cond: elsifCond, body: elsifBody });
    }

    let elseBody: StStmt[] = [];
    if (this.matchKeyword('ELSE')) {
      elseBody = this.parseStatementList(
        errors,
        (t) => t.kind === 'keyword' && t.upper === 'END_IF',
      );
    }

    this.expectKeyword('END_IF');
    this.matchPunct(';');

    return { kind: 'If', branches, elseBody, line: start.line };
  }

  private parseCaseStatement(errors: StSyntaxError[]): StCaseStmt {
    const start = this.next(); // CASE
    const expr = this.parseExpression();
    this.expectKeyword('OF');

    const branches: StCaseBranch[] = [];
    while (
      !this.atEnd() &&
      !(this.peek().kind === 'keyword' && (this.peek().upper === 'ELSE' || this.peek().upper === 'END_CASE'))
    ) {
      const labels: StCaseLabel[] = [];
      do {
        const label = this.parseCaseLabel();
        if (label) labels.push(label);
      } while (this.matchPunct(','));

      if (!this.expectPunct(':')) {
        // Skip to avoid infinite loop
        while (
          !this.atEnd() &&
          !(this.peek().kind === 'keyword' && (this.peek().upper === 'ELSE' || this.peek().upper === 'END_CASE'))
        ) {
          this.next();
        }
        break;
      }

      const body = this.parseStatementList(
        errors,
        (t) =>
          t.kind === 'eof' ||
          (t.kind === 'keyword' && (t.upper === 'ELSE' || t.upper === 'END_CASE')) ||
          this.isCaseLabelStart(t),
      );
      branches.push({ labels, body });
    }

    let elseBody: StStmt[] = [];
    if (this.matchKeyword('ELSE')) {
      elseBody = this.parseStatementList(
        errors,
        (t) => t.kind === 'keyword' && t.upper === 'END_CASE',
      );
    }

    this.expectKeyword('END_CASE');
    this.matchPunct(';');

    return { kind: 'Case', expr, branches, elseBody, line: start.line };
  }

  private isCaseLabelStart(tok: Token): boolean {
    if (tok.kind === 'number') return true;
    if (tok.kind === 'op' && tok.text === '-') return true;
    if (tok.kind === 'keyword' && (tok.upper === 'TRUE' || tok.upper === 'FALSE')) return true;
    return false;
  }

  private parseCaseLabel(): StCaseLabel | undefined {
    const tok = this.peek();
    if (tok.kind === 'keyword' && (tok.upper === 'TRUE' || tok.upper === 'FALSE')) {
      this.next();
      const v = tok.upper === 'TRUE' ? 1 : 0;
      return { low: v, high: v, isBool: true };
    }
    const low = this.parseCaseInteger();
    if (low === undefined) return undefined;
    if (this.matchPunct('..')) {
      const high = this.parseCaseInteger();
      return { low, high: high ?? low };
    }
    if (this.peek().kind === 'punct' && this.peek().text === '.') {
      this.errors.push({
        line: tok.line,
        column: tok.column,
        message: "Expected '..' in CASE range",
      });
      this.next();
    }
    return { low, high: low };
  }

  private parseCaseInteger(): number | undefined {
    let sign = 1;
    if (this.matchOp('-')) sign = -1;
    else this.matchOp('+');
    const tok = this.peek();
    if (tok.kind === 'number') {
      this.next();
      return sign * Math.trunc(tok.value ?? 0);
    }
    this.errors.push({
      line: tok.line,
      column: tok.column,
      message: `Expected integer CASE label, found '${tok.text || 'EOF'}'`,
    });
    return undefined;
  }

  private parseForStatement(errors: StSyntaxError[]): StForStmt {
    const startTok = this.next(); // FOR
    const varTok = this.expectIdent('FOR loop variable');
    this.expectOp(':=');
    const start = this.parseExpression();
    this.expectKeyword('TO');
    const end = this.parseExpression();
    let by: StExpr | undefined;
    if (this.matchKeyword('BY')) {
      by = this.parseExpression();
    }
    this.expectKeyword('DO');
    const body = this.parseStatementList(
      errors,
      (t) => t.kind === 'keyword' && t.upper === 'END_FOR',
    );
    this.expectKeyword('END_FOR');
    this.matchPunct(';');
    return {
      kind: 'For',
      variable: varTok?.text ?? '_',
      start,
      end,
      by,
      body,
      line: startTok.line,
    };
  }

  private parseWhileStatement(errors: StSyntaxError[]): StWhileStmt {
    const start = this.next(); // WHILE
    const cond = this.parseExpression();
    this.expectKeyword('DO');
    const body = this.parseStatementList(
      errors,
      (t) => t.kind === 'keyword' && t.upper === 'END_WHILE',
    );
    this.expectKeyword('END_WHILE');
    this.matchPunct(';');
    return { kind: 'While', cond, body, line: start.line };
  }

  private parseRepeatStatement(errors: StSyntaxError[]): StRepeatStmt {
    const start = this.next(); // REPEAT
    const body = this.parseStatementList(
      errors,
      (t) => t.kind === 'keyword' && t.upper === 'UNTIL',
    );
    this.expectKeyword('UNTIL');
    const until = this.parseExpression();
    this.expectKeyword('END_REPEAT');
    this.matchPunct(';');
    return { kind: 'Repeat', body, until, line: start.line };
  }

  private parseStatementList(errors: StSyntaxError[], stop: (tok: Token) => boolean): StStmt[] {
    const stmts: StStmt[] = [];
    while (!this.atEnd() && !stop(this.peek())) {
      const before = this.pos;
      const stmt = this.parseStatement(errors);
      if (stmt) {
        stmts.push(stmt);
      } else if (this.pos === before) {
        const bad = this.peek();
        if (bad.kind === 'eof' || stop(bad)) break;
        this.next();
      }
    }
    return stmts;
  }

  // Expression precedence climbing / recursive descent

  private parseExpression(): StExpr {
    return this.parseOr();
  }

  private parseOr(): StExpr {
    let left = this.parseXor();
    while (this.peek().kind === 'keyword' && this.peek().upper === 'OR') {
      this.next();
      const right = this.parseXor();
      left = { kind: 'Binary', op: 'OR', left, right };
    }
    return left;
  }

  private parseXor(): StExpr {
    let left = this.parseAnd();
    while (this.peek().kind === 'keyword' && this.peek().upper === 'XOR') {
      this.next();
      const right = this.parseAnd();
      left = { kind: 'Binary', op: 'XOR', left, right };
    }
    return left;
  }

  private parseAnd(): StExpr {
    let left = this.parseEquality();
    while (this.peek().kind === 'keyword' && this.peek().upper === 'AND') {
      // Ensure AND is not a call in infix position (impossible after left expr)
      this.next();
      const right = this.parseEquality();
      left = { kind: 'Binary', op: 'AND', left, right };
    }
    return left;
  }

  private parseEquality(): StExpr {
    let left = this.parseComparison();
    while (this.peek().kind === 'op' && (this.peek().text === '=' || this.peek().text === '<>')) {
      const op = this.next().text as '=' | '<>';
      const right = this.parseComparison();
      left = { kind: 'Binary', op, left, right };
    }
    return left;
  }

  private parseComparison(): StExpr {
    let left = this.parseAdditive();
    while (
      this.peek().kind === 'op' &&
      (this.peek().text === '<' ||
        this.peek().text === '<=' ||
        this.peek().text === '>' ||
        this.peek().text === '>=')
    ) {
      const op = this.next().text as '<' | '<=' | '>' | '>=';
      const right = this.parseAdditive();
      left = { kind: 'Binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(): StExpr {
    let left = this.parseMultiplicative();
    while (this.peek().kind === 'op' && (this.peek().text === '+' || this.peek().text === '-')) {
      const op = this.next().text as '+' | '-';
      const right = this.parseMultiplicative();
      left = { kind: 'Binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): StExpr {
    let left = this.parsePower();
    while (
      (this.peek().kind === 'op' && (this.peek().text === '*' || this.peek().text === '/')) ||
      (this.peek().kind === 'keyword' &&
        this.peek().upper === 'MOD' &&
        !(this.peek(1).kind === 'punct' && this.peek(1).text === '('))
    ) {
      const tok = this.next();
      const op: StBinaryOp = tok.kind === 'keyword' ? 'MOD' : (tok.text as '*' | '/');
      const right = this.parsePower();
      left = { kind: 'Binary', op, left, right };
    }
    return left;
  }

  private parsePower(): StExpr {
    const base = this.parseUnary();
    if (this.peek().kind === 'op' && this.peek().text === '**') {
      this.next();
      const exp = this.parsePower();
      return { kind: 'Binary', op: '**', left: base, right: exp };
    }
    return base;
  }

  private parseUnary(): StExpr {
    const tok = this.peek();
    if (tok.kind === 'op' && (tok.text === '-' || tok.text === '+')) {
      this.next();
      const operand = this.parseUnary();
      return { kind: 'Unary', op: tok.text, operand };
    }
    if (tok.kind === 'keyword' && tok.upper === 'NOT') {
      this.next();
      const operand = this.parseUnary();
      return { kind: 'Unary', op: 'NOT', operand };
    }
    // Functional form of logical keywords: AND(a,b), OR(a,b), XOR(a,b), MOD(a,b)
    if (
      tok.kind === 'keyword' &&
      (tok.upper === 'AND' || tok.upper === 'OR' || tok.upper === 'XOR' || tok.upper === 'MOD') &&
      this.peek(1).kind === 'punct' &&
      this.peek(1).text === '('
    ) {
      this.next();
      const args = this.parseCallArgs();
      return { kind: 'Call', name: tok.upper, args };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): StExpr {
    const tok = this.peek();

    if (tok.kind === 'keyword' && (tok.upper === 'TRUE' || tok.upper === 'FALSE')) {
      this.next();
      return { kind: 'BoolLit', value: tok.upper === 'TRUE' };
    }

    if (tok.kind === 'number') {
      this.next();
      return { kind: 'NumLit', value: tok.value ?? 0 };
    }

    if (tok.kind === 'time') {
      this.next();
      return { kind: 'TimeLit', valueMs: tok.value ?? 0 };
    }

    if (tok.kind === 'punct' && tok.text === '(') {
      this.next();
      const expr = this.parseExpression();
      this.expectPunct(')');
      return expr;
    }

    if (tok.kind === 'ident') {
      this.next();
      if (this.matchPunct('(')) {
        this.pos--; // Rewind '(' so parseCallArgs consumes it cleanly
        const args = this.parseCallArgs();
        return { kind: 'Call', name: tok.text, args };
      }
      if (this.matchPunct('.')) {
        const member = this.expectIdent('member name');
        return {
          kind: 'MemberRef',
          object: tok.text,
          member: member?.text ?? '_',
        };
      }
      return { kind: 'VarRef', name: tok.text };
    }

    this.errors.push({
      line: tok.line,
      column: tok.column,
      message: `Unexpected token '${tok.text || 'EOF'}' in expression`,
    });
    // Avoid swallowing end-of-block tokens if possible
    if (tok.kind !== 'eof') {
      this.next();
    }
    return { kind: 'NumLit', value: 0 };
  }

  private parseCallArgs(): StExpr[] {
    this.expectPunct('(');
    const args: StExpr[] = [];
    if (!this.matchPunct(')')) {
      do {
        args.push(this.parseExpression());
      } while (this.matchPunct(','));
      this.expectPunct(')');
    }
    return args;
  }
}

// ---------------------------------------------------------------------------
// Function Block States
// ---------------------------------------------------------------------------

interface FbRuntime {
  fbType: StFbType;
  // Common/persistent state
  prevIn: boolean;
  active: boolean;
  elapsedMs: number;
  // Outputs
  Q: boolean;
  ET: number;
  // Counter / SR / RS
  CV: number;
  Q1: boolean;
  // Timers preset state (for UI inspection)
  PT: number;
  PV: number;
}

function createFbRuntime(fbType: StFbType): FbRuntime {
  return {
    fbType,
    prevIn: false,
    active: false,
    elapsedMs: 0,
    Q: false,
    ET: 0,
    CV: 0,
    Q1: false,
    PT: 0,
    PV: 0,
  };
}

class StControlAbort {
  readonly kind: 'exit' | 'return' | 'error';
  readonly message: string;

  constructor(kind: 'exit' | 'return' | 'error', message = '') {
    this.kind = kind;
    this.message = message;
  }
}

// ---------------------------------------------------------------------------
// StructuredTextEngine
// ---------------------------------------------------------------------------

export class StructuredTextEngine {
  private source: string;
  private ast: StProgramNode | undefined;
  private compileErrors: StSyntaxError[] = [];
  private variableTypes = new Map<string, StVarType>();
  private canonicalNames = new Map<string, string>();
  private declaredVarNames: string[] = [];
  private variables: Record<string, StValue> = {};
  private fbInstances = new Map<string, FbRuntime>();
  private fbNameMap = new Map<string, string>(); // lower -> canonical
  private initialized = false;

  constructor(source = '') {
    this.source = source;
    if (source.trim().length > 0) {
      this.compile(source);
    }
  }

  /** Compile Structured Text source code into an AST and symbol table. */
  compile(source: string): StCompileResult {
    this.source = source;
    this.ast = undefined;
    this.compileErrors = [];
    this.variableTypes.clear();
    this.canonicalNames.clear();
    this.declaredVarNames = [];
    this.variables = {};
    this.fbInstances.clear();
    this.fbNameMap.clear();
    this.initialized = false;

    const errors: StSyntaxError[] = [];
    const tokens = tokenize(source, errors);
    const parser = new Parser(tokens, errors);
    const ast = parser.parseProgram(errors);

    // Symbol registration and validation
    for (const decl of ast.declarations) {
      const key = decl.name.toLowerCase();
      if (this.variableTypes.has(key) || this.fbNameMap.has(key)) {
        errors.push({
          line: decl.line,
          column: 1,
          message: `Duplicate declaration '${decl.name}'`,
        });
        continue;
      }
      this.variableTypes.set(key, decl.type);
      this.canonicalNames.set(key, decl.name);
      this.declaredVarNames.push(decl.name);
    }

    for (const fb of ast.fbDeclarations) {
      const key = fb.name.toLowerCase();
      if (this.variableTypes.has(key) || this.fbNameMap.has(key)) {
        errors.push({
          line: fb.line,
          column: 1,
          message: `Duplicate declaration '${fb.name}'`,
        });
        continue;
      }
      this.fbNameMap.set(key, fb.name);
      this.fbInstances.set(key, createFbRuntime(fb.fbType));
    }

    // Discover implicit FB instances used in statements (without VAR declaration)
    this.discoverImplicitFbs(ast.statements, errors);

    this.ast = ast;
    this.compileErrors = errors;
    return {
      ok: errors.length === 0,
      errors: [...errors],
      programName: ast.programName,
      variableNames: [...this.declaredVarNames],
      fbInstances: [...this.fbInstances.entries()].map(([key, rt]) => ({
        name: this.fbNameMap.get(key) ?? key,
        fbType: rt.fbType,
      })),
    };
  }

  private discoverImplicitFbs(stmts: StStmt[], errors: StSyntaxError[]): void {
    for (const stmt of stmts) {
      switch (stmt.kind) {
        case 'FbCall': {
          const key = stmt.instance.toLowerCase();
          if (this.fbNameMap.has(key)) {
            // Validate that it's not registered as a plain variable
            continue;
          }
          if (this.variableTypes.has(key)) {
            errors.push({
              line: stmt.line,
              column: 1,
              message: `'${stmt.instance}' is declared as a variable, not a function block instance`,
            });
            continue;
          }
          const inferred = inferFbTypeFromArgs(stmt.args.map((a) => a.name));
          this.fbNameMap.set(key, stmt.instance);
          this.fbInstances.set(key, createFbRuntime(inferred));
          break;
        }
        case 'If':
          for (const b of stmt.branches) this.discoverImplicitFbs(b.body, errors);
          this.discoverImplicitFbs(stmt.elseBody, errors);
          break;
        case 'Case':
          for (const b of stmt.branches) this.discoverImplicitFbs(b.body, errors);
          this.discoverImplicitFbs(stmt.elseBody, errors);
          break;
        case 'For':
        case 'While':
          this.discoverImplicitFbs(stmt.body, errors);
          break;
        case 'Repeat':
          this.discoverImplicitFbs(stmt.body, errors);
          break;
        default:
          break;
      }
    }
  }

  /** Reset all variables and function block states, applying declared initial values. */
  reset(): void {
    this.variables = {};
    this.fbInstances.clear();
    if (!this.ast) {
      this.initialized = false;
      return;
    }

    for (const fb of this.ast.fbDeclarations) {
      const key = fb.name.toLowerCase();
      this.fbNameMap.set(key, fb.name);
      this.fbInstances.set(key, createFbRuntime(fb.fbType));
    }
    for (const [key, fb] of this.fbInstances.entries()) {
      if (!this.fbNameMap.has(key)) {
        this.fbNameMap.set(key, key);
      }
      void fb;
    }

    // Initialize declared variables
    for (const decl of this.ast.declarations) {
      const key = decl.name.toLowerCase();
      let val: StValue = decl.type === 'BOOL' ? false : 0;
      if (decl.initExpr) {
        val = this.evalExpr(decl.initExpr);
      }
      this.variables[decl.name] = coerceToType(val, decl.type);
      this.canonicalNames.set(key, decl.name);
    }

    this.initialized = true;
  }

  /**
   * Execute a single deterministic PLC scan step.
   * @param dtMs elapsed simulation time since previous scan in milliseconds.
   * @param inputs optional input variable values applied before program execution.
   */
  scan(dtMs = 10, inputs?: Record<string, StValue>): PlcRuntimeState {
    if (this.compileErrors.length > 0 || !this.ast) {
      return {
        variables: { ...this.variables },
        scanTimeMs: dtMs,
        errors: this.compileErrors.map(
          (e) => `Line ${e.line}:${e.column}: ${e.message}`,
        ),
      };
    }

    if (!this.initialized) {
      this.reset();
    }

    // Apply inputs to runtime variables
    if (inputs) {
      for (const [rawName, rawVal] of Object.entries(inputs)) {
        const key = rawName.toLowerCase();
        const canonical = this.canonicalNames.get(key) ?? rawName;
        this.canonicalNames.set(key, canonical);
        const varType = this.variableTypes.get(key);
        if (varType) {
          this.variables[canonical] = coerceToType(rawVal, varType);
        } else {
          this.variables[canonical] = typeof rawVal === 'boolean'
            ? rawVal
            : rawVal;
        }
      }
    }

    const errors: string[] = [];
    let loopIterations = 0;
    let stepMs = Number.isFinite(dtMs) && dtMs >= 0 ? dtMs : 0;

    try {
      this.execStatements(this.ast.statements, {
        dtMs: stepMs,
        getLoopIterations: () => loopIterations,
        incrementLoopIterations: (count = 1) => {
          loopIterations += count;
          if (loopIterations > MAX_LOOP_ITERATIONS) {
            throw new StControlAbort(
              'error',
              `Loop iteration guard exceeded (${MAX_LOOP_ITERATIONS} iterations per scan)`,
            );
          }
        },
      });
    } catch (err) {
      if (err instanceof StControlAbort) {
        if (err.kind === 'error') {
          errors.push(err.message);
        }
      } else {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    void stepMs;
    return {
      variables: { ...this.variables },
      scanTimeMs: dtMs,
      errors,
    };
  }

  /** Current snapshot of all runtime variables. */
  getVariables(): Record<string, StValue> {
    return { ...this.variables };
  }

  /** Read an exported or internal variable (case-insensitive). */
  getVariable(name: string): StValue | undefined {
    const key = name.toLowerCase();
    const canonical = this.canonicalNames.get(key) ?? name;
    return this.variables[canonical];
  }

  /** Read an output member of a function block instance (e.g. T1.Q, C1.CV). */
  getFbOutput(instance: string, member: string): StValue | undefined {
    return this.readFbMember(instance.toLowerCase(), member.toLowerCase());
  }

  /** Query function block state string for diagnostics. */
  getFbSummary(instance: string): Record<string, StValue> | undefined {
    const key = instance.toLowerCase();
    const rt = this.fbInstances.get(key);
    if (!rt) return undefined;
    if (rt.fbType === 'TON' || rt.fbType === 'TOF' || rt.fbType === 'TP') {
      return { Q: rt.Q, ET: rt.ET, PT: rt.PT };
    }
    if (rt.fbType === 'CTU' || rt.fbType === 'CTD') {
      return { Q: rt.Q, CV: rt.CV, PV: rt.PV };
    }
    if (rt.fbType === 'SR' || rt.fbType === 'RS') {
      return { Q1: rt.Q1, Q: rt.Q1 };
    }
    return { Q: rt.Q };
  }

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  private execStatements(
    stmts: StStmt[],
    ctx: {
      dtMs: number;
      getLoopIterations: () => number;
      incrementLoopIterations: (count?: number) => void;
    },
  ): void {
    for (const stmt of stmts) {
      this.execStatement(stmt, ctx);
    }
  }

  private execStatement(
    stmt: StStmt,
    ctx: {
      dtMs: number;
      getLoopIterations: () => number;
      incrementLoopIterations: (count?: number) => void;
    },
  ): void {
    switch (stmt.kind) {
      case 'Assign': {
        if (stmt.targetMember !== undefined) {
          throw new StControlAbort(
            'error',
            `Line ${stmt.line}: Cannot assign directly to function block output '${stmt.target}.${stmt.targetMember}'`,
          );
        }
        const val = this.evalExpr(stmt.value);
        this.assignVariable(stmt.target, val);
        break;
      }

      case 'FbCall': {
        this.execFbCall(stmt, ctx.dtMs);
        break;
      }

      case 'If': {
        for (const branch of stmt.branches) {
          if (toBool(this.evalExpr(branch.cond))) {
            this.execStatements(branch.body, ctx);
            return;
          }
        }
        this.execStatements(stmt.elseBody, ctx);
        break;
      }

      case 'Case': {
        const selector = toNum(this.evalExpr(stmt.expr));
        let matched = false;
        for (const branch of stmt.branches) {
          for (const label of branch.labels) {
            if (selector >= label.low && selector <= label.high) {
              matched = true;
              break;
            }
          }
          if (matched) {
            this.execStatements(branch.body, ctx);
            break;
          }
        }
        if (!matched) {
          this.execStatements(stmt.elseBody, ctx);
        }
        break;
      }

      case 'For': {
        const startVal = toNum(this.evalExpr(stmt.start));
        const endVal = toNum(this.evalExpr(stmt.end));
        const stepVal = stmt.by ? toNum(this.evalExpr(stmt.by)) : 1;
        if (stepVal === 0) {
          throw new StControlAbort('error', `Line ${stmt.line}: FOR loop BY step cannot be zero`);
        }
        let current = startVal;
        const key = stmt.variable.toLowerCase();
        const varType = this.variableTypes.get(key);
        while (stepVal > 0 ? current <= endVal : current >= endVal) {
          ctx.incrementLoopIterations(1);
          const coerced = varType && varType !== 'BOOL' && varType !== 'REAL'
            ? Math.trunc(current)
            : current;
          this.assignVariable(stmt.variable, coerced);
          try {
            this.execStatements(stmt.body, ctx);
          } catch (err) {
            if (err instanceof StControlAbort && err.kind === 'exit') {
              break;
            }
            throw err;
          }
          current += stepVal;
        }
        break;
      }

      case 'While': {
        while (toBool(this.evalExpr(stmt.cond))) {
          ctx.incrementLoopIterations(1);
          try {
            this.execStatements(stmt.body, ctx);
          } catch (err) {
            if (err instanceof StControlAbort && err.kind === 'exit') {
              break;
            }
            throw err;
          }
        }
        break;
      }

      case 'Repeat': {
        while (true) {
          ctx.incrementLoopIterations(1);
          try {
            this.execStatements(stmt.body, ctx);
          } catch (err) {
            if (err instanceof StControlAbort && err.kind === 'exit') {
              break;
            }
            throw err;
          }
          if (toBool(this.evalExpr(stmt.until))) {
            break;
          }
        }
        break;
      }

      case 'Exit': {
        throw new StControlAbort('exit');
      }

      case 'Return': {
        throw new StControlAbort('return');
      }
    }
  }

  private assignVariable(rawName: string, value: StValue): void {
    const key = rawName.toLowerCase();
    const canonical = this.canonicalNames.get(key);
    if (canonical !== undefined) {
      const varType = this.variableTypes.get(key);
      if (varType) {
        this.variables[canonical] = coerceToType(value, varType);
      } else {
        this.variables[canonical] = value;
      }
      return;
    }
    // Implicit variable creation (allows undeclared I/O symbols)
    this.canonicalNames.set(key, rawName);
    this.variables[rawName] = value;
    if (typeof value === 'boolean') {
      this.variableTypes.set(key, 'BOOL');
    } else {
      this.variableTypes.set(key, 'REAL');
    }
  }

  private readVariable(rawName: string): StValue {
    const key = rawName.toLowerCase();
    const canonical = this.canonicalNames.get(key);
    if (canonical !== undefined && Object.prototype.hasOwnProperty.call(this.variables, canonical)) {
      return this.variables[canonical]!;
    }
    if (this.fbNameMap.has(key)) {
      // Referencing FB instance name directly (rare, e.g. boolean state)
      return this.readFbMember(key, 'q') ?? false;
    }
    // Default for undeclared reads
    return false;
  }

  private readFbMember(fbKey: string, memberLower: string): StValue | undefined {
    const rt = this.fbInstances.get(fbKey);
    if (!rt) return undefined;
    switch (rt.fbType) {
      case 'TON':
      case 'TOF':
      case 'TP':
        if (memberLower === 'q') return rt.Q;
        if (memberLower === 'et') return rt.ET;
        if (memberLower === 'pt') return rt.PT;
        return undefined;
      case 'CTU':
      case 'CTD':
        if (memberLower === 'q') return rt.Q;
        if (memberLower === 'cv') return rt.CV;
        if (memberLower === 'pv') return rt.PV;
        return undefined;
      case 'R_TRIG':
      case 'F_TRIG':
        if (memberLower === 'q') return rt.Q;
        return undefined;
      case 'SR':
      case 'RS':
        if (memberLower === 'q1' || memberLower === 'q') return rt.Q1;
        return undefined;
    }
  }

  private execFbCall(
    stmt: StFbCallStmt,
    dtMs: number,
  ): void {
    const key = stmt.instance.toLowerCase();
    let rt = this.fbInstances.get(key);
    if (!rt) {
      // Lazy creation if somehow not discovered during compile (e.g. in dead branch)
      const inferred = inferFbTypeFromArgs(stmt.args.map((a) => a.name));
      rt = createFbRuntime(inferred);
      this.fbInstances.set(key, rt);
      this.fbNameMap.set(key, stmt.instance);
    }

    // Evaluate named arguments
    const argMap = new Map<string, StValue>();
    for (const arg of stmt.args) {
      argMap.set(arg.name.toUpperCase(), this.evalExpr(arg.value));
    }

    switch (rt.fbType) {
      case 'TON': {
        const inVal = toBool(argMap.get('IN') ?? false);
        const ptMs = Math.max(0, toNum(argMap.get('PT') ?? rt.PT));
        rt.PT = ptMs;
        if (!inVal) {
          rt.Q = false;
          rt.ET = 0;
          rt.prevIn = false;
          rt.active = false;
        } else if (!rt.prevIn) {
          // Rising edge of IN: start timer
          rt.active = true;
          rt.elapsedMs = 0;
          rt.prevIn = true;
          if (ptMs <= 0) {
            rt.Q = true;
            rt.ET = 0;
          } else {
            rt.Q = false;
            rt.ET = 0;
          }
        } else if (rt.active) {
          rt.elapsedMs += dtMs;
          if (rt.elapsedMs >= ptMs) {
            rt.elapsedMs = ptMs;
            rt.Q = true;
            rt.ET = ptMs;
          } else {
            rt.Q = false;
            rt.ET = rt.elapsedMs;
          }
        }
        break;
      }

      case 'TOF': {
        const inVal = toBool(argMap.get('IN') ?? false);
        const ptMs = Math.max(0, toNum(argMap.get('PT') ?? rt.PT));
        rt.PT = ptMs;
        if (inVal) {
          rt.Q = true;
          rt.ET = 0;
          rt.elapsedMs = 0;
          rt.active = false;
          rt.prevIn = true;
        } else if (rt.prevIn) {
          // Falling edge of IN: start off-delay
          rt.prevIn = false;
          rt.elapsedMs = 0;
          if (ptMs <= 0) {
            rt.Q = false;
            rt.ET = 0;
            rt.active = false;
          } else {
            rt.Q = true;
            rt.ET = 0;
            rt.active = true;
          }
        } else if (rt.active) {
          rt.elapsedMs += dtMs;
          if (rt.elapsedMs >= ptMs) {
            rt.Q = false;
            rt.ET = 0;
            rt.elapsedMs = 0;
            rt.active = false;
          } else {
            rt.Q = true;
            rt.ET = rt.elapsedMs;
          }
        } else {
          rt.Q = false;
          rt.ET = 0;
        }
        break;
      }

      case 'TP': {
        const inVal = toBool(argMap.get('IN') ?? false);
        const ptMs = Math.max(0, toNum(argMap.get('PT') ?? rt.PT));
        rt.PT = ptMs;
        if (!rt.active) {
          if (inVal && !rt.prevIn) {
            if (ptMs <= 0) {
              rt.Q = false;
              rt.ET = 0;
              rt.active = false;
            } else {
              rt.active = true;
              rt.elapsedMs = 0;
              rt.Q = true;
              rt.ET = 0;
            }
          } else {
            rt.Q = false;
            rt.ET = 0;
          }
          rt.prevIn = inVal;
        } else {
          rt.elapsedMs += dtMs;
          if (rt.elapsedMs >= ptMs) {
            rt.Q = false;
            rt.ET = 0;
            rt.elapsedMs = 0;
            rt.active = false;
          } else {
            rt.Q = true;
            rt.ET = rt.elapsedMs;
          }
          rt.prevIn = inVal;
        }
        break;
      }

      case 'CTU': {
        const cuVal = toBool(argMap.get('CU') ?? false);
        const rVal = toBool(argMap.get('R') ?? false);
        const pvVal = Math.trunc(toNum(argMap.get('PV') ?? rt.PV));
        rt.PV = pvVal;
        if (rVal) {
          rt.CV = 0;
          rt.Q = false;
          rt.prevIn = cuVal;
        } else {
          if (cuVal && !rt.prevIn) {
            rt.CV += 1;
          }
          rt.Q = rt.CV >= pvVal;
          rt.prevIn = cuVal;
        }
        break;
      }

      case 'CTD': {
        const cdVal = toBool(argMap.get('CD') ?? false);
        const ldVal = toBool(argMap.get('LD') ?? false);
        const pvVal = Math.trunc(toNum(argMap.get('PV') ?? rt.PV));
        rt.PV = pvVal;
        if (ldVal) {
          rt.CV = pvVal;
          rt.Q = rt.CV <= 0;
          rt.prevIn = cdVal;
        } else {
          if (cdVal && !rt.prevIn) {
            rt.CV -= 1;
          }
          rt.Q = rt.CV <= 0;
          rt.prevIn = cdVal;
        }
        break;
      }

      case 'R_TRIG': {
        const clk = toBool(argMap.get('CLK') ?? false);
        rt.Q = clk && !rt.prevIn;
        rt.prevIn = clk;
        break;
      }

      case 'F_TRIG': {
        const clk = toBool(argMap.get('CLK') ?? false);
        rt.Q = !clk && rt.prevIn;
        rt.prevIn = clk;
        break;
      }

      case 'SR': {
        const set1 = toBool(argMap.get('SET1') ?? argMap.get('S1') ?? false);
        const reset = toBool(argMap.get('RESET') ?? argMap.get('R') ?? false);
        // Set-dominant flip-flop
        if (set1) {
          rt.Q1 = true;
        } else if (reset) {
          rt.Q1 = false;
        }
        break;
      }

      case 'RS': {
        const reset1 = toBool(argMap.get('RESET1') ?? argMap.get('R1') ?? false);
        const set = toBool(argMap.get('SET') ?? argMap.get('S') ?? false);
        // Reset-dominant flip-flop
        if (reset1) {
          rt.Q1 = false;
        } else if (set) {
          rt.Q1 = true;
        }
        break;
      }
    }
  }

  private evalExpr(expr: StExpr): StValue {
    switch (expr.kind) {
      case 'BoolLit':
        return expr.value;
      case 'NumLit':
        return expr.value;
      case 'TimeLit':
        return expr.valueMs;
      case 'VarRef':
        return this.readVariable(expr.name);
      case 'MemberRef': {
        const fbKey = expr.object.toLowerCase();
        const memberLower = expr.member.toLowerCase();
        const val = this.readFbMember(fbKey, memberLower);
        if (val !== undefined) {
          return val;
        }
        throw new StControlAbort(
          'error',
          `Unknown function block or member '${expr.object}.${expr.member}'`,
        );
      }
      case 'Unary': {
        const val = this.evalExpr(expr.operand);
        switch (expr.op) {
          case '-':
            return -toNum(val);
          case '+':
            return toNum(val);
          case 'NOT':
            return !toBool(val);
        }
        break;
      }
      case 'Binary': {
        // Short-circuit logical operators
        if (expr.op === 'AND') {
          const left = toBool(this.evalExpr(expr.left));
          if (!left) return false;
          return toBool(this.evalExpr(expr.right));
        }
        if (expr.op === 'OR') {
          const left = toBool(this.evalExpr(expr.left));
          if (left) return true;
          return toBool(this.evalExpr(expr.right));
        }
        if (expr.op === 'XOR') {
          const left = toBool(this.evalExpr(expr.left));
          const right = toBool(this.evalExpr(expr.right));
          return left !== right;
        }

        const left = this.evalExpr(expr.left);
        const right = this.evalExpr(expr.right);
        return evalBinaryNumericOrCompare(expr.op, left, right);
      }
      case 'Call':
        return this.evalBuiltinCall(expr.name.toUpperCase(), expr.args);
    }
  }

  private evalBuiltinCall(name: string, argExprs: StExpr[]): StValue {
    if (!BUILTIN_FUNCS.has(name)) {
      throw new StControlAbort('error', `Unknown built-in function '${name}'`);
    }

    const args = argExprs.map((a) => this.evalExpr(a));

    switch (name) {
      case 'ABS': {
        const x = args[0];
        return x === undefined ? 0 : Math.abs(toNum(x));
      }
      case 'MIN': {
        if (args.length === 0) return 0;
        if (args.every((v) => typeof v === 'boolean')) {
          return args.every((v) => v as boolean);
        }
        let m = toNum(args[0]!);
        for (let i = 1; i < args.length; i++) {
          const v = toNum(args[i]!);
          if (v < m) m = v;
        }
        return m;
      }
      case 'MAX': {
        if (args.length === 0) return 0;
        if (args.every((v) => typeof v === 'boolean')) {
          return args.some((v) => v as boolean);
        }
        let m = toNum(args[0]!);
        for (let i = 1; i < args.length; i++) {
          const v = toNum(args[i]!);
          if (v > m) m = v;
        }
        return m;
      }
      case 'LIMIT': {
        const mn = toNum(args[0] ?? 0);
        const input = toNum(args[1] ?? 0);
        const mx = toNum(args[2] ?? 0);
        const lo = Math.min(mn, mx);
        const hi = Math.max(mn, mx);
        return Math.min(hi, Math.max(lo, input));
      }
      case 'SEL': {
        const g = toBool(args[0] ?? false);
        return g ? (args[2] ?? 0) : (args[1] ?? 0);
      }
      case 'MUX': {
        const k = Math.trunc(toNum(args[0] ?? 0));
        const choices = args.slice(1);
        if (k < 0 || k >= choices.length) return 0;
        return choices[k]!;
      }
      case 'SQRT': {
        const x = toNum(args[0] ?? 0);
        return x <= 0 ? 0 : Math.sqrt(x);
      }
      case 'SIN':
        return Math.sin(toNum(args[0] ?? 0));
      case 'COS':
        return Math.cos(toNum(args[0] ?? 0));
      case 'MOD': {
        const a = toNum(args[0] ?? 0);
        const b = toNum(args[1] ?? 0);
        return b === 0 ? 0 : a % b;
      }
      case 'INT_TO_REAL':
        return toNum(args[0] ?? 0);
      case 'REAL_TO_INT':
        return Math.round(toNum(args[0] ?? 0));
      case 'NOT':
        return !toBool(args[0] ?? false);
      case 'AND':
        return args.every((a) => toBool(a));
      case 'OR':
        return args.some((a) => toBool(a));
      case 'XOR': {
        const a = toBool(args[0] ?? false);
        const b = toBool(args[1] ?? false);
        return a !== b;
      }
    }
    return 0;
  }
}

function inferFbTypeFromArgs(argNames: string[]): StFbType {
  const upper = new Set(argNames.map((n) => n.toUpperCase()));
  if (upper.has('SET1') || upper.has('S1')) return 'SR';
  if (upper.has('RESET1') || upper.has('R1')) return 'RS';
  if (upper.has('CU')) return 'CTU';
  if (upper.has('CD') || upper.has('LD')) return 'CTD';
  if (upper.has('CLK')) return 'R_TRIG';
  return 'TON';
}

function toBool(value: StValue | undefined): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
  return false;
}

function toNum(value: StValue | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return 0;
}

function coerceToType(value: StValue, type: StVarType): StValue {
  switch (type) {
    case 'BOOL':
      return toBool(value);
    case 'INT':
    case 'DINT':
      return Math.trunc(toNum(value));
    case 'REAL':
      return toNum(value);
    case 'TIME': {
      const n = toNum(value);
      return n < 0 ? 0 : n;
    }
  }
}

function evalBinaryNumericOrCompare(op: StBinaryOp, left: StValue, right: StValue): StValue {
  switch (op) {
    case '+':
      return toNum(left) + toNum(right);
    case '-':
      return toNum(left) - toNum(right);
    case '*':
      return toNum(left) * toNum(right);
    case '/': {
      const denom = toNum(right);
      const num = toNum(left);
      return denom === 0 ? 0 : num / denom;
    }
    case 'MOD': {
      const denom = toNum(right);
      const num = toNum(left);
      return denom === 0 ? 0 : num % denom;
    }
    case '**':
      return toNum(left) ** toNum(right);
    case '=':
    case '<>':
    case '<':
    case '<=':
    case '>':
    case '>=': {
      let cmp: number;
      if (typeof left === 'boolean' && typeof right === 'boolean') {
        cmp = left === right ? 0 : left ? 1 : -1;
      } else {
        const l = toNum(left);
        const r = toNum(right);
        cmp = l < r ? -1 : l > r ? 1 : 0;
      }
      switch (op) {
        case '=':
          return cmp === 0;
        case '<>':
          return cmp !== 0;
        case '<':
          return cmp < 0;
        case '<=':
          return cmp <= 0;
        case '>':
          return cmp > 0;
        case '>=':
          return cmp >= 0;
      }
      break;
    }
    case 'AND':
      return toBool(left) && toBool(right);
    case 'OR':
      return toBool(left) || toBool(right);
    case 'XOR':
      return toBool(left) !== toBool(right);
  }
}
