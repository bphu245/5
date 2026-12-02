import crypto from 'crypto';
import fs from 'fs';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import path from 'path';
import { UPLOADS_DIR } from './db.ts';

export const QUESTION_IMAGES_DIR = path.join(UPLOADS_DIR, 'question-images');

interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: Array<XmlNode | string>;
}

const VOID_OR_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (_m, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const cp = parseInt(code.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    }
    if (code.startsWith('#')) {
      const cp = parseInt(code.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    }
    return VOID_OR_ENTITY_MAP[code] ?? `&${code};`;
  });
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function parseXml(xml: string): XmlNode {
  const root: XmlNode = { tag: '#root', attrs: {}, children: [] };
  const stack: XmlNode[] = [root];

  const tokenRegex = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z0-9_:-]+)([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;

  while ((m = tokenRegex.exec(xml)) !== null) {
    if (m[1] !== undefined) {
      stack[stack.length - 1].children.push(m[1]);
      continue;
    }
    if (m[2] !== undefined) {
      const isClosing = m[2] === '/';
      const tag = m[3];
      const rest = m[4] || '';
      const selfClosing = !isClosing && rest.trimEnd().endsWith('/');
      if (isClosing) {
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].tag === tag) {
            stack.length = i;
            break;
          }
        }
      } else {
        const cleanAttrStr = selfClosing ? rest.replace(/\/\s*$/, '') : rest;
        const node: XmlNode = { tag, attrs: parseAttributes(cleanAttrStr), children: [] };
        stack[stack.length - 1].children.push(node);
        if (!selfClosing) {
          stack.push(node);
        }
      }
      continue;
    }
    if (m[5] !== undefined) {
      const decoded = decodeXmlEntities(m[5]);
      if (decoded.length > 0) {
        stack[stack.length - 1].children.push(decoded);
      }
    }
  }

  return root;
}

function isXmlNode(child: XmlNode | string): child is XmlNode {
  return typeof child !== 'string';
}

function findChild(node: XmlNode, tag: string): XmlNode | undefined {
  for (const ch of node.children) {
    if (isXmlNode(ch) && ch.tag === tag) return ch;
  }
  return undefined;
}

function findChildren(node: XmlNode, tag: string): XmlNode[] {
  const out: XmlNode[] = [];
  for (const ch of node.children) {
    if (isXmlNode(ch) && ch.tag === tag) out.push(ch);
  }
  return out;
}

function collectText(node: XmlNode): string {
  let out = '';
  for (const ch of node.children) {
    if (typeof ch === 'string') out += ch;
    else out += collectText(ch);
  }
  return out;
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
};

const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
};

function toMappedScript(text: string, map: Record<string, string>): string | null {
  let out = '';
  for (const ch of text) {
    if (ch === ' ') {
      out += ' ';
      continue;
    }
    const mapped = map[ch];
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

const SYMBOL_FONT_CHAR_MAP: Record<string, string> = {
  F0B1: '±',
  F0B4: '×',
  F0B8: '÷',
  F0A3: '≤',
  F0B3: '≥',
  F0B9: '≠',
  F0BB: '≈',
  F0D6: '√',
  F0A5: '∞',
  F0B0: '°',
  F0AE: '→',
  F0AB: '↔',
  F0DE: '⇒',
  F0DB: '⇔',
  F0CE: '∈',
  F0CF: '∉',
  F0C6: '∅',
  F0C7: '∩',
  F0C8: '∪',
  F0CC: '⊂',
  F0CD: '⊆',
  F022: '∀',
  F024: '∃',
  F0E5: '∑',
  F0D5: '∏',
  F0F2: '∫',
  F070: 'π',
  F061: 'α',
  F062: 'β',
  F067: 'γ',
  F064: 'δ',
  F044: 'Δ',
  F065: 'ε',
  F071: 'θ',
  F06C: 'λ',
  F06D: 'μ',
  F072: 'ρ',
  F073: 'σ',
  F066: 'φ',
  F077: 'ω',
  F057: 'Ω',
};

const OMML_UNICODE_TO_LATEX: Record<string, string> = {
  '×': '\\times ',
  '÷': '\\div ',
  '±': '\\pm ',
  '∓': '\\mp ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\neq ',
  '≈': '\\approx ',
  '≡': '\\equiv ',
  '∞': '\\infty ',
  '→': '\\to ',
  '⇒': '\\Rightarrow ',
  '⇔': '\\Leftrightarrow ',
  '∈': '\\in ',
  '∉': '\\notin ',
  '⊂': '\\subset ',
  '⊆': '\\subseteq ',
  '∪': '\\cup ',
  '∩': '\\cap ',
  '∅': '\\emptyset ',
  '∀': '\\forall ',
  '∃': '\\exists ',
  '∂': '\\partial ',
  '∇': '\\nabla ',
  '·': '\\cdot ',
  '⋅': '\\cdot ',
  α: '\\alpha ',
  β: '\\beta ',
  γ: '\\gamma ',
  δ: '\\delta ',
  Δ: '\\Delta ',
  ε: '\\varepsilon ',
  θ: '\\theta ',
  λ: '\\lambda ',
  μ: '\\mu ',
  π: '\\pi ',
  ρ: '\\rho ',
  σ: '\\sigma ',
  φ: '\\varphi ',
  ω: '\\omega ',
  Ω: '\\Omega ',
  '°': '^\\circ ',
};

function ommlNodeToLatex(node: XmlNode): string {
  const tag = node.tag;
  if (tag === 'm:t') {
    let raw = collectText(node);
    let out = '';
    for (const ch of raw) {
      out += OMML_UNICODE_TO_LATEX[ch] ?? ch;
    }
    return out;
  }
  if (tag === 'm:r') {
    return findChildren(node, 'm:t')
      .map((t) => ommlNodeToLatex(t))
      .join('');
  }
  if (tag === 'm:f') {
    const num = findChild(node, 'm:num');
    const den = findChild(node, 'm:den');
    return `\\frac{${num ? ommlNodeToLatex(num).trim() : ''}}{${den ? ommlNodeToLatex(den).trim() : ''}}`;
  }
  if (tag === 'm:sSup') {
    const e = findChild(node, 'm:e');
    const sup = findChild(node, 'm:sup');
    const base = e ? ommlNodeToLatex(e).trim() : '';
    const wrappedBase = base.length > 1 && !base.startsWith('{') && !base.startsWith('\\') ? `{${base}}` : base;
    return `${wrappedBase}^{${sup ? ommlNodeToLatex(sup).trim() : ''}}`;
  }
  if (tag === 'm:sSub') {
    const e = findChild(node, 'm:e');
    const sub = findChild(node, 'm:sub');
    const base = e ? ommlNodeToLatex(e).trim() : '';
    const wrappedBase = base.length > 1 && !base.startsWith('{') && !base.startsWith('\\') ? `{${base}}` : base;
    return `${wrappedBase}_{${sub ? ommlNodeToLatex(sub).trim() : ''}}`;
  }
  if (tag === 'm:sSubSup') {
    const e = findChild(node, 'm:e');
    const sub = findChild(node, 'm:sub');
    const sup = findChild(node, 'm:sup');
    const base = e ? ommlNodeToLatex(e).trim() : '';
    return `{${base}}_{${sub ? ommlNodeToLatex(sub).trim() : ''}}^{${sup ? ommlNodeToLatex(sup).trim() : ''}}`;
  }
  if (tag === 'm:rad') {
    const deg = findChild(node, 'm:deg');
    const e = findChild(node, 'm:e');
    const degText = deg ? ommlNodeToLatex(deg).trim() : '';
    const inner = e ? ommlNodeToLatex(e).trim() : '';
    return degText ? `\\sqrt[${degText}]{${inner}}` : `\\sqrt{${inner}}`;
  }
  if (tag === 'm:nary') {
    const pr = findChild(node, 'm:naryPr');
    const chrNode = pr ? findChild(pr, 'm:chr') : undefined;
    const chr = chrNode?.attrs['m:val'] || '∫';
    const opMap: Record<string, string> = {
      '∫': '\\int',
      '∬': '\\iint',
      '∭': '\\iiint',
      '∮': '\\oint',
      '∑': '\\sum',
      '∏': '\\prod',
      '⋃': '\\bigcup',
      '⋂': '\\bigcap',
    };
    const op = opMap[chr] || '\\int';
    const sub = findChild(node, 'm:sub');
    const sup = findChild(node, 'm:sup');
    const e = findChild(node, 'm:e');
    const subStr = sub ? ommlNodeToLatex(sub).trim() : '';
    const supStr = sup ? ommlNodeToLatex(sup).trim() : '';
    const body = e ? ommlNodeToLatex(e).trim() : '';
    return `${op}${subStr ? `_{${subStr}}` : ''}${supStr ? `^{${supStr}}` : ''} ${body}`;
  }
  if (tag === 'm:d') {
    const pr = findChild(node, 'm:dPr');
    const begChr = pr ? findChild(pr, 'm:begChr')?.attrs['m:val'] ?? '(' : '(';
    const endChr = pr ? findChild(pr, 'm:endChr')?.attrs['m:val'] ?? ')' : ')';
    const escDelim = (d: string) => {
      if (!d) return '.';
      if (d === '{' || d === '}') return `\\${d}`;
      return d;
    };
    const parts = findChildren(node, 'm:e').map((e) => ommlNodeToLatex(e).trim());
    return `\\left${escDelim(begChr)} ${parts.join(', ')} \\right${escDelim(endChr)}`;
  }
  if (tag === 'm:func') {
    const fName = findChild(node, 'm:fName');
    const e = findChild(node, 'm:e');
    const nameStr = fName ? ommlNodeToLatex(fName).trim() : '';
    const knownFuncs = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'ln', 'log', 'lim', 'max', 'min', 'sup', 'inf'];
    const formattedName = knownFuncs.includes(nameStr) ? `\\${nameStr}` : nameStr;
    return `${formattedName} ${e ? ommlNodeToLatex(e).trim() : ''}`;
  }
  if (tag === 'm:limLow') {
    const e = findChild(node, 'm:e');
    const lim = findChild(node, 'm:lim');
    const base = e ? ommlNodeToLatex(e).trim() : '';
    const sub = lim ? ommlNodeToLatex(lim).trim() : '';
    const formattedBase = base === 'lim' ? '\\lim' : base;
    return `${formattedBase}_{${sub}}`;
  }
  if (tag === 'm:limUpp') {
    const e = findChild(node, 'm:e');
    const lim = findChild(node, 'm:lim');
    return `${e ? ommlNodeToLatex(e).trim() : ''}^{${lim ? ommlNodeToLatex(lim).trim() : ''}}`;
  }
  if (tag === 'm:m') {
    const rows = findChildren(node, 'm:mr').map((mr) =>
      findChildren(mr, 'm:e')
        .map((e) => ommlNodeToLatex(e).trim())
        .join(' & ')
    );
    return `\\begin{matrix} ${rows.join(' \\\\ ')} \\end{matrix}`;
  }
  if (tag === 'm:acc') {
    const pr = findChild(node, 'm:accPr');
    const chr = pr ? findChild(pr, 'm:chr')?.attrs['m:val'] || '' : '';
    const e = findChild(node, 'm:e');
    const inner = e ? ommlNodeToLatex(e).trim() : '';
    if (chr === '\u20D7' || chr === '→') return `\\vec{${inner}}`;
    if (chr === '\u0304' || chr === '¯') return `\\overline{${inner}}`;
    if (chr === '\u0302' || chr === '^') return `\\hat{${inner}}`;
    return `\\overline{${inner}}`;
  }
  if (tag === 'm:bar') {
    const e = findChild(node, 'm:e');
    return `\\overline{${e ? ommlNodeToLatex(e).trim() : ''}}`;
  }
  if (tag === 'm:eqArr') {
    const rows = findChildren(node, 'm:e').map((e) => ommlNodeToLatex(e).trim());
    return `\\begin{aligned} ${rows.join(' \\\\ ')} \\end{aligned}`;
  }

  let out = '';
  for (const ch of node.children) {
    if (isXmlNode(ch)) {
      if (ch.tag === 'm:oMathPr' || ch.tag.endsWith('Pr')) continue;
      out += ommlNodeToLatex(ch);
    }
  }
  return out;
}

interface NumberingLevelDef {
  start: number;
  numFmt: string;
  lvlText: string;
}

interface NumberingMap {
  abstractNums: Map<string, Map<number, NumberingLevelDef>>;
  nums: Map<string, { abstractNumId: string; overrides: Map<number, number> }>;
  styleNumMap: Map<string, { numId: string; ilvl: number }>;
}

function parseNumberingAndStyles(numberingXml: string | null, stylesXml: string | null): NumberingMap {
  const abstractNums = new Map<string, Map<number, NumberingLevelDef>>();
  const nums = new Map<string, { abstractNumId: string; overrides: Map<number, number> }>();
  const styleNumMap = new Map<string, { numId: string; ilvl: number }>();

  if (numberingXml) {
    const root = parseXml(numberingXml);
    const numberingRoot = findChild(root, 'w:numbering') || root;

    for (const abs of findChildren(numberingRoot, 'w:abstractNum')) {
      const absId = abs.attrs['w:abstractNumId'];
      if (!absId) continue;
      const lvlMap = new Map<number, NumberingLevelDef>();
      for (const lvl of findChildren(abs, 'w:lvl')) {
        const ilvl = Number(lvl.attrs['w:ilvl'] ?? '0');
        const startNode = findChild(lvl, 'w:start');
        const fmtNode = findChild(lvl, 'w:numFmt');
        const textNode = findChild(lvl, 'w:lvlText');
        lvlMap.set(ilvl, {
          start: Number(startNode?.attrs['w:val'] ?? '1') || 1,
          numFmt: fmtNode?.attrs['w:val'] ?? 'decimal',
          lvlText: textNode?.attrs['w:val'] ?? `%${ilvl + 1}.`,
        });
      }
      abstractNums.set(absId, lvlMap);
    }

    for (const num of findChildren(numberingRoot, 'w:num')) {
      const numId = num.attrs['w:numId'];
      const absRef = findChild(num, 'w:abstractNumId')?.attrs['w:val'];
      if (!numId || !absRef) continue;
      const overrides = new Map<number, number>();
      for (const ov of findChildren(num, 'w:lvlOverride')) {
        const ilvl = Number(ov.attrs['w:ilvl'] ?? '0');
        const startOv = findChild(ov, 'w:startOverride')?.attrs['w:val'];
        if (startOv !== undefined) {
          const val = Number(startOv);
          if (Number.isFinite(val)) overrides.set(ilvl, val);
        }
      }
      nums.set(numId, { abstractNumId: absRef, overrides });
    }
  }

  if (stylesXml) {
    const root = parseXml(stylesXml);
    const stylesRoot = findChild(root, 'w:styles') || root;
    for (const st of findChildren(stylesRoot, 'w:style')) {
      const styleId = st.attrs['w:styleId'];
      if (!styleId) continue;
      const pPr = findChild(st, 'w:pPr');
      const numPr = pPr ? findChild(pPr, 'w:numPr') : undefined;
      if (!numPr) continue;
      const numId = findChild(numPr, 'w:numId')?.attrs['w:val'];
      const ilvl = Number(findChild(numPr, 'w:ilvl')?.attrs['w:val'] ?? '0');
      if (numId && numId !== '0') {
        styleNumMap.set(styleId, { numId, ilvl });
      }
    }
  }

  return { abstractNums, nums, styleNumMap };
}

function formatNumberValue(n: number, numFmt: string): string {
  if (numFmt === 'upperLetter') {
    const idx = ((n - 1) % 26) + 65;
    return String.fromCharCode(idx);
  }
  if (numFmt === 'lowerLetter') {
    const idx = ((n - 1) % 26) + 97;
    return String.fromCharCode(idx);
  }
  if (numFmt === 'upperRoman' || numFmt === 'lowerRoman') {
    const romans: Array<[number, string]> = [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ];
    let val = Math.max(1, n);
    let res = '';
    for (const [k, sym] of romans) {
      while (val >= k) {
        res += sym;
        val -= k;
      }
    }
    return numFmt === 'lowerRoman' ? res.toLowerCase() : res;
  }
  return String(n);
}

const MIME_EXT_ALLOWLIST: Record<string, string> = {
  '.png': '.png',
  '.jpg': '.jpg',
  '.jpeg': '.jpg',
  '.gif': '.gif',
  '.webp': '.webp',
  '.bmp': '.bmp',
};

async function extractMediaRels(zip: JSZip): Promise<Map<string, string>> {
  const relMap = new Map<string, string>();
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (!relsFile) return relMap;

  const relsXml = await relsFile.async('string');
  const root = parseXml(relsXml);
  const relsRoot = findChild(root, 'Relationships') || root;

  if (!fs.existsSync(QUESTION_IMAGES_DIR)) {
    fs.mkdirSync(QUESTION_IMAGES_DIR, { recursive: true });
  }

  for (const rel of findChildren(relsRoot, 'Relationship')) {
    const id = rel.attrs['Id'];
    const target = rel.attrs['Target'] || '';
    const type = rel.attrs['Type'] || '';
    if (!id || !target) continue;
    if (!type.includes('/image') && !target.startsWith('media/')) continue;

    const normalizedTarget = target.replace(/^\/+/, '').startsWith('word/')
      ? target.replace(/^\/+/, '')
      : `word/${target.replace(/^\.?\//, '')}`;

    const mediaFile = zip.file(normalizedTarget);
    if (!mediaFile) continue;

    const ext = path.extname(normalizedTarget).toLowerCase();
    const safeExt = MIME_EXT_ALLOWLIST[ext];
    if (!safeExt) continue;

    const buf = await mediaFile.async('nodebuffer');
    if (buf.length === 0 || buf.length > 10 * 1024 * 1024) continue;

    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 20);
    const fileName = `qimg_${hash}${safeExt}`;
    const destPath = path.resolve(QUESTION_IMAGES_DIR, fileName);
    if (!destPath.startsWith(QUESTION_IMAGES_DIR + path.sep)) continue;

    if (!fs.existsSync(destPath)) {
      fs.writeFileSync(destPath, buf);
    }
    relMap.set(id, `/api/question-images/${fileName}`);
  }

  return relMap;
}

function findDescendantEmbedId(node: XmlNode): string | null {
  if (node.tag === 'a:blip' && node.attrs['r:embed']) {
    return node.attrs['r:embed'];
  }
  if (node.tag === 'v:imagedata' && node.attrs['r:id']) {
    return node.attrs['r:id'];
  }
  for (const ch of node.children) {
    if (isXmlNode(ch)) {
      const found = findDescendantEmbedId(ch);
      if (found) return found;
    }
  }
  return null;
}

function extractRunContent(runNode: XmlNode, mediaMap: Map<string, string>): string {
  const rPr = findChild(runNode, 'w:rPr');
  const vertAlign = rPr ? findChild(rPr, 'w:vertAlign')?.attrs['w:val'] : undefined;

  let text = '';
  for (const ch of runNode.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.tag === 'w:t' || ch.tag === 'w:delText') {
      text += collectText(ch);
    } else if (ch.tag === 'w:tab') {
      text += '\t';
    } else if (ch.tag === 'w:br' || ch.tag === 'w:cr') {
      text += '\n';
    } else if (ch.tag === 'w:noBreakHyphen') {
      text += '-';
    } else if (ch.tag === 'w:sym') {
      const code = (ch.attrs['w:char'] || '').toUpperCase();
      text += SYMBOL_FONT_CHAR_MAP[code] || '';
    } else if (ch.tag === 'w:drawing' || ch.tag === 'w:pict') {
      const relId = findDescendantEmbedId(ch);
      if (relId && mediaMap.has(relId)) {
        text += ` ![hình](${mediaMap.get(relId)}) `;
      }
    }
  }

  if (vertAlign === 'superscript' && text.length > 0 && text.length <= 8) {
    const mapped = toMappedScript(text, SUPERSCRIPT_MAP);
    if (mapped) return mapped;
  }
  if (vertAlign === 'subscript' && text.length > 0 && text.length <= 8) {
    const mapped = toMappedScript(text, SUBSCRIPT_MAP);
    if (mapped) return mapped;
  }

  return text;
}

interface NumberingTracker {
  counters: Map<string, Map<number, number>>;
  questionOptionSeq: number;
  inQuestion: boolean;
  questionNumId: string | null;
}

function resolveParagraphPrefix(
  pNode: XmlNode,
  rawLineText: string,
  numbering: NumberingMap,
  tracker: NumberingTracker
): string {
  const trimmed = rawLineText.trim();
  const isExplicitQuestionHeader = /^(?:Câu|Bài|Question)\s*\d+\s*[:.)\-]?/i.test(trimmed);
  if (isExplicitQuestionHeader) {
    tracker.inQuestion = true;
    tracker.questionOptionSeq = 0;
    return '';
  }

  const pPr = findChild(pNode, 'w:pPr');
  let numId: string | undefined;
  let ilvl = 0;

  const numPr = pPr ? findChild(pPr, 'w:numPr') : undefined;
  if (numPr) {
    numId = findChild(numPr, 'w:numId')?.attrs['w:val'];
    ilvl = Number(findChild(numPr, 'w:ilvl')?.attrs['w:val'] ?? '0');
  } else {
    const pStyle = pPr ? findChild(pPr, 'w:pStyle')?.attrs['w:val'] : undefined;
    if (pStyle && numbering.styleNumMap.has(pStyle)) {
      const styleRef = numbering.styleNumMap.get(pStyle)!;
      numId = styleRef.numId;
      ilvl = styleRef.ilvl;
    }
  }

  if (!numId || numId === '0') {
    return '';
  }

  const numDef = numbering.nums.get(numId);
  const absMap = numDef ? numbering.abstractNums.get(numDef.abstractNumId) : undefined;
  const lvlDef = absMap?.get(ilvl);

  if (!tracker.counters.has(numId)) {
    tracker.counters.set(numId, new Map<number, number>());
  }
  const lvlCounters = tracker.counters.get(numId)!;

  // Reset deeper levels whenever a shallower level advances
  for (const existingLvl of Array.from(lvlCounters.keys())) {
    if (existingLvl > ilvl) {
      lvlCounters.delete(existingLvl);
    }
  }

  const startVal = numDef?.overrides.get(ilvl) ?? lvlDef?.start ?? 1;
  const currentVal = lvlCounters.has(ilvl) ? lvlCounters.get(ilvl)! + 1 : startVal;
  lvlCounters.set(ilvl, currentVal);

  const numFmt = lvlDef?.numFmt || 'decimal';
  const lvlText = lvlDef?.lvlText || `%${ilvl + 1}.`;

  if (numFmt === 'bullet' || numFmt === 'none') {
    return '';
  }

  // Already has literal prefix like "A. ..." or "1. ..."
  if (/^(?:[A-Fa-f]\s*[.)\-:]|\d+\s*[.)])/.test(trimmed)) {
    return '';
  }

  // Question-level numbering ("Câu %1:" or top-level decimal list for questions)
  const hasQuestionKeywordInLvl = /(?:câu|bài|question)/i.test(lvlText);
  const isQuestionListItem =
    hasQuestionKeywordInLvl ||
    (numFmt === 'decimal' &&
      ilvl === 0 &&
      (!tracker.inQuestion || tracker.questionNumId === numId || tracker.questionOptionSeq >= 2));

  if (isQuestionListItem) {
    const formatted = lvlText.replace(/%(\d+)/g, (_m, idxStr: string) => {
      const targetLvl = Number(idxStr) - 1;
      const val = lvlCounters.get(targetLvl) ?? currentVal;
      const fmt = absMap?.get(targetLvl)?.numFmt ?? numFmt;
      return formatNumberValue(val, fmt);
    });
    tracker.inQuestion = true;
    tracker.questionOptionSeq = 0;
    tracker.questionNumId = numId;
    return `${formatted} `;
  }

  // Option-level numbering (A, B, C, D) via Word numPr
  const isLetterFormat = numFmt === 'upperLetter' || numFmt === 'lowerLetter';
  const isNestedOption = tracker.inQuestion && (isLetterFormat || ilvl > 0);
  if (isLetterFormat || isNestedOption) {
    tracker.inQuestion = true;
    tracker.questionOptionSeq++;
    // Always label options A, B, C, D in order per question even if Word numId continues across questions
    const optionIndex = tracker.questionOptionSeq;
    const clampedIdx = Math.min(Math.max(1, optionIndex), 6);
    const letter = String.fromCharCode(64 + clampedIdx);
    return `${letter}. `;
  }

  // Fallback decimal formatting (e.g., sub-items 1., 2., 3. inside a stem)
  const formatted = lvlText.replace(/%(\d+)/g, (_m, idxStr: string) => {
    const targetLvl = Number(idxStr) - 1;
    const val = lvlCounters.get(targetLvl) ?? currentVal;
    const fmt = absMap?.get(targetLvl)?.numFmt ?? numFmt;
    return formatNumberValue(val, fmt);
  });
  return `${formatted} `;
}

function extractParagraphText(
  pNode: XmlNode,
  mediaMap: Map<string, string>,
  numbering: NumberingMap,
  tracker: NumberingTracker
): string {
  let body = '';
  for (const ch of pNode.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.tag === 'w:r') {
      body += extractRunContent(ch, mediaMap);
    } else if (ch.tag === 'w:hyperlink' || ch.tag === 'w:ins' || ch.tag === 'w:smartTag' || ch.tag === 'w:sdt') {
      const inner = ch.tag === 'w:sdt' ? findChild(ch, 'w:sdtContent') || ch : ch;
      for (const sub of inner.children) {
        if (isXmlNode(sub) && sub.tag === 'w:r') {
          body += extractRunContent(sub, mediaMap);
        }
      }
    } else if (ch.tag === 'm:oMathPara') {
      const oMaths = findChildren(ch, 'm:oMath');
      const latex = oMaths.map((m) => ommlNodeToLatex(m).trim()).filter(Boolean).join(' \\\\ ');
      if (latex) body += ` $$${latex}$$ `;
    } else if (ch.tag === 'm:oMath') {
      const latex = ommlNodeToLatex(ch).trim();
      if (latex) body += ` $${latex}$ `;
    }
  }

  const normalizedLines = body
    .split(/\n/)
    .map((part) => part.replace(/\u00A0/g, ' '))
    .filter((part, idx, arr) => part.trim().length > 0 || (arr.length === 1 && part.length > 0));

  const joined = normalizedLines.join('\n').trimEnd();
  if (!joined.trim()) return '';

  const prefix = resolveParagraphPrefix(pNode, joined, numbering, tracker);
  return `${prefix}${joined.trimStart()}`;
}

function extractTableLines(
  tblNode: XmlNode,
  mediaMap: Map<string, string>,
  numbering: NumberingMap,
  tracker: NumberingTracker
): string[] {
  const lines: string[] = [];

  for (const tr of findChildren(tblNode, 'w:tr')) {
    const cellBlocks: string[][] = [];
    for (const tc of findChildren(tr, 'w:tc')) {
      const cellLines: string[] = [];
      for (const ch of tc.children) {
        if (!isXmlNode(ch)) continue;
        if (ch.tag === 'w:p') {
          const pText = extractParagraphText(ch, mediaMap, numbering, tracker);
          if (pText.trim()) cellLines.push(pText);
        } else if (ch.tag === 'w:tbl') {
          cellLines.push(...extractTableLines(ch, mediaMap, numbering, tracker));
        }
      }
      if (cellLines.length > 0) {
        cellBlocks.push(cellLines);
      }
    }

    if (cellBlocks.length === 0) continue;

    // Handle 2-column question tables like "| Câu 1 | Nội dung... |"
    if (
      cellBlocks.length >= 2 &&
      cellBlocks[0].length === 1 &&
      /^(?:Câu|Bài|Question)\s*\d+\s*[:.)\-]?$/i.test(cellBlocks[0][0].trim())
    ) {
      const label = cellBlocks[0][0].trim().replace(/[:.)\-]?$/, ':');
      const restFirst = cellBlocks[1][0].trim();
      lines.push(`${label} ${restFirst}`);
      for (let i = 1; i < cellBlocks[1].length; i++) {
        lines.push(cellBlocks[1][i]);
      }
      for (let c = 2; c < cellBlocks.length; c++) {
        lines.push(...cellBlocks[c]);
      }
      continue;
    }

    for (const block of cellBlocks) {
      lines.push(...block);
    }
  }

  return lines;
}

function collectAllTextRuns(node: XmlNode): string {
  let out = '';
  for (const ch of node.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.tag === 'w:t' || ch.tag === 'w:delText') {
      out += collectText(ch);
    } else if (ch.tag === 'w:tab') {
      out += ' ';
    } else if (ch.tag === 'w:br' || ch.tag === 'w:cr' || ch.tag === 'w:p') {
      const inner = ch.tag === 'w:p' ? collectAllTextRuns(ch) : '';
      out += inner ? `\n${inner}\n` : '\n';
    } else {
      out += collectAllTextRuns(ch);
    }
  }
  return out;
}

async function extractHeaderExamCodeLine(zip: JSZip): Promise<string | null> {
  const headerPaths = Object.keys(zip.files).filter((p) => /^word\/header\d*\.xml$/i.test(p));
  for (const hPath of headerPaths) {
    const file = zip.file(hPath);
    if (!file) continue;
    try {
      const xml = await file.async('string');
      const root = parseXml(xml);
      const raw = collectAllTextRuns(root);
      const lines = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && l.length <= 120);
      for (const line of lines) {
        if (/(?:mã\s*đề|ma\s*de|exam\s*code)\s*(?:[:=\-#]|\s)\s*[A-Za-z0-9_-]*\d/i.test(line)) {
          return line;
        }
      }
    } catch {
      // Ignore malformed header XML
    }
  }
  return null;
}

export async function extractWordDocumentText(buffer: Buffer): Promise<string> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const docFile = zip.file('word/document.xml');
    if (!docFile) {
      const fallback = await mammoth.extractRawText({ buffer });
      return fallback.value;
    }

    const docXml = await docFile.async('string');
    const numberingXml = (await zip.file('word/numbering.xml')?.async('string')) ?? null;
    const stylesXml = (await zip.file('word/styles.xml')?.async('string')) ?? null;

    const numbering = parseNumberingAndStyles(numberingXml, stylesXml);
    const mediaMap = await extractMediaRels(zip);

    const root = parseXml(docXml);
    const docNode = findChild(root, 'w:document') || root;
    const bodyNode = findChild(docNode, 'w:body') || docNode;

    const tracker: NumberingTracker = {
      counters: new Map(),
      questionOptionSeq: 0,
      inQuestion: false,
      questionNumId: null,
    };

    const outputLines: string[] = [];

    for (const ch of bodyNode.children) {
      if (!isXmlNode(ch)) continue;
      if (ch.tag === 'w:p') {
        const line = extractParagraphText(ch, mediaMap, numbering, tracker);
        if (line.trim()) {
          outputLines.push(line);
        }
      } else if (ch.tag === 'w:tbl') {
        outputLines.push(...extractTableLines(ch, mediaMap, numbering, tracker));
      } else if (ch.tag === 'w:sdt') {
        const sdtContent = findChild(ch, 'w:sdtContent');
        if (sdtContent) {
          for (const sub of sdtContent.children) {
            if (isXmlNode(sub) && sub.tag === 'w:p') {
              const line = extractParagraphText(sub, mediaMap, numbering, tracker);
              if (line.trim()) outputLines.push(line);
            } else if (isXmlNode(sub) && sub.tag === 'w:tbl') {
              outputLines.push(...extractTableLines(sub, mediaMap, numbering, tracker));
            }
          }
        }
      }
    }

    const bodyText = outputLines.join('\n').trim();
    if (bodyText.length > 0) {
      const hasBodyExamCode = /(?:mã\s*đề|ma\s*de|exam\s*code)\s*(?:[:=\-#]|\s)\s*[A-Za-z0-9_-]*\d/i.test(
        outputLines.slice(0, 30).join('\n')
      );
      if (!hasBodyExamCode) {
        const headerCodeLine = await extractHeaderExamCodeLine(zip);
        if (headerCodeLine) {
          return `${headerCodeLine}\n${bodyText}`;
        }
      }
      return bodyText;
    }
  } catch {
    // Fallback to mammoth if XML structure is unusual
  }

  const fallback = await mammoth.extractRawText({ buffer });
  return fallback.value;
}
