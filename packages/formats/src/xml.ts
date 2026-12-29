// SPDX-License-Identifier: AGPL-3.0-only
// Pure-TypeScript XML DOM parser and serializer (zero external dependencies, browser & Node compatible).

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function encodeXmlEntities(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(attrText)) !== null) {
    const name = match[1];
    if (!name) continue;
    const val = match[2] !== undefined ? match[2] : (match[3] ?? '');
    attrs[name] = decodeXmlEntities(val);
  }
  return attrs;
}

/** Parses an XML document string into a lightweight tree. Handles BOM, prolog, comments, CDATA, and self-closing tags. */
export function parseXml(source: string): XmlNode {
  const src = source.replace(/^\uFEFF/, '');
  const len = src.length;
  let i = 0;

  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;

  while (i < len) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      const tail = src.slice(i);
      const top = stack[stack.length - 1];
      if (top && tail.length > 0) {
        top.text += decodeXmlEntities(tail);
      }
      break;
    }

    if (lt > i) {
      const textChunk = src.slice(i, lt);
      const top = stack[stack.length - 1];
      if (top) {
        top.text += decodeXmlEntities(textChunk);
      }
    }

    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      const cdata = end === -1 ? src.slice(lt + 9) : src.slice(lt + 9, end);
      const top = stack[stack.length - 1];
      if (top) top.text += cdata;
      i = end === -1 ? len : end + 3;
      continue;
    }

    if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }

    if (src.startsWith('<!', lt)) {
      const end = src.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Scan tag end respecting quoted attribute strings
    let gt = -1;
    let quote: string | null = null;
    for (let j = lt + 1; j < len; j++) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }
    if (gt === -1) break;

    const rawTag = src.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim();
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s]?.tag === closeName) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = body.search(/[\s\t\r\n]/);
    const tagName = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
    const attrPart = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1);

    const node: XmlNode = {
      tag: tagName,
      attrs: attrPart ? parseAttributes(attrPart) : {},
      children: [],
      text: '',
    };

    const parent = stack[stack.length - 1];
    if (parent) {
      parent.children.push(node);
    } else if (!root) {
      root = node;
    }

    if (!selfClosing) {
      stack.push(node);
    }
  }

  if (!root) {
    throw new Error('Invalid XML: no root element found');
  }
  return root;
}

export function findChild(node: XmlNode, tag: string, attrFilter?: Record<string, string>): XmlNode | undefined {
  for (const ch of node.children) {
    if (ch.tag !== tag) continue;
    if (attrFilter) {
      let ok = true;
      for (const [k, v] of Object.entries(attrFilter)) {
        if (ch.attrs[k] !== v) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
    }
    return ch;
  }
  return undefined;
}

export function findChildren(node: XmlNode, tag: string): XmlNode[] {
  return node.children.filter((ch) => ch.tag === tag);
}

export function serializeXml(node: XmlNode, indent = 0): string {
  const pad = '  '.repeat(indent);
  const attrsStr = Object.entries(node.attrs)
    .map(([k, v]) => ` ${k}="${encodeXmlEntities(v)}"`)
    .join('');
  const trimmedText = node.text.trim();
  if (node.children.length === 0 && trimmedText.length === 0) {
    return `${pad}<${node.tag}${attrsStr} />`;
  }
  if (node.children.length === 0) {
    return `${pad}<${node.tag}${attrsStr}>${encodeXmlEntities(trimmedText)}</${node.tag}>`;
  }
  const inner = node.children.map((c) => serializeXml(c, indent + 1)).join('\n');
  const textPart = trimmedText.length > 0 ? `${pad}  ${encodeXmlEntities(trimmedText)}\n` : '';
  return `${pad}<${node.tag}${attrsStr}>\n${textPart}${inner}\n${pad}</${node.tag}>`;
}
