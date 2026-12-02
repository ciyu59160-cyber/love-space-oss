import zlib from "node:zlib";
import path from "node:path";

const escHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Minimal pure-Node ZIP reader using End-of-Central-Directory (supports data descriptors & UTF-8 names).
 */
export function readZipEntries(buf) {
  const entries = new Map();
  let eocdOffset = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error("不是有效的 ZIP/DOCX 文档结构");

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries && ptr + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localHdrOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    ptr += 46 + nameLen + extraLen + commentLen;

    if (localHdrOffset + 30 > buf.length) continue;
    if (buf.readUInt32LE(localHdrOffset) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localHdrOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHdrOffset + 28);
    const dataStart = localHdrOffset + 30 + lNameLen + lExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);

    try {
      if (method === 0) {
        entries.set(name, rawSlice);
      } else if (method === 8) {
        entries.set(name, zlib.inflateRawSync(rawSlice));
      }
    } catch (_) {}
  }
  return entries;
}

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

const IMG_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp"
};

export function convertDocxBufferToHtml(buf) {
  const entries = readZipEntries(buf);
  const docXmlBuf = entries.get("word/document.xml");
  if (!docXmlBuf) throw new Error("未在 DOCX 中找到正文 word/document.xml");

  const relsMap = new Map();
  const relsBuf = entries.get("word/_rels/document.xml.rels");
  if (relsBuf) {
    const relsXml = relsBuf.toString("utf8");
    for (const m of relsXml.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)) {
      relsMap.set(m[1], m[2]);
    }
  }

  const xml = docXmlBuf.toString("utf8");
  const bodyMatch = xml.match(/<w:body[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const renderParagraph = (pXml) => {
    const styleMatch = pXml.match(/<w:pStyle\s+w:val="([^"]+)"/);
    const styleVal = styleMatch ? styleMatch[1].toLowerCase() : "";
    let tag = "p";
    if (styleVal.includes("heading1") || styleVal === "1" || styleVal === "title") tag = "h2";
    else if (styleVal.includes("heading2") || styleVal === "2") tag = "h3";
    else if (styleVal.includes("heading3") || styleVal === "3") tag = "h4";

    const parts = [];
    for (const rMatch of pXml.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g)) {
      const rXml = rMatch[1];
      const isBold = /<w:b(?:\s|\/|>)/.test(rXml);
      const isItalic = /<w:i(?:\s|\/|>)/.test(rXml);
      const isUnderline = /<w:u(?:\s|\/|>)/.test(rXml);

      // Embedded image check (a:blip r:embed="rIdX")
      const blip = rXml.match(/r:embed="([^"]+)"/);
      if (blip && relsMap.has(blip[1])) {
        const target = relsMap.get(blip[1]).replace(/^\/+/, "");
        const mediaKey = target.startsWith("word/") ? target : `word/${target}`;
        const imgBuf = entries.get(mediaKey);
        const ext = path.extname(mediaKey).toLowerCase();
        if (imgBuf && IMG_MIME[ext] && imgBuf.length < 4 * 1024 * 1024) {
          parts.push(`<img class="doc-img" src="data:${IMG_MIME[ext]};base64,${imgBuf.toString("base64")}" alt="" />`);
        }
      }

      let runText = "";
      for (const tok of rXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<(w:br|w:tab)\b[^>]*\/?>/g)) {
        if (tok[2] === "w:br") runText += "\n";
        else if (tok[2] === "w:tab") runText += "\t";
        else runText += decodeXmlEntities(tok[1]);
      }
      if (runText) {
        let htmlTxt = escHtml(runText).replace(/\n/g, "<br/>");
        if (isBold) htmlTxt = `<strong>${htmlTxt}</strong>`;
        if (isItalic) htmlTxt = `<em>${htmlTxt}</em>`;
        if (isUnderline) htmlTxt = `<u>${htmlTxt}</u>`;
        parts.push(htmlTxt);
      }
    }
    const inner = parts.join("").trim();
    if (!inner) return "";
    return `<${tag}>${inner}</${tag}>`;
  };

  // Tokenize top-level tables and paragraphs in document order
  const out = [];
  const blockRe = /<w:tbl\b[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  for (const bm of bodyXml.matchAll(blockRe)) {
    const block = bm[0];
    if (block.startsWith("<w:tbl")) {
      const rows = [];
      for (const tr of block.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)) {
        const cells = [];
        for (const tc of tr[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
          const cellPs = [...tc[1].matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)]
            .map((p) => renderParagraph(p[0]).replace(/^<\/?p>/g, ""))
            .filter(Boolean)
            .join("<br/>");
          cells.push(`<td>${cellPs || "&nbsp;"}</td>`);
        }
        if (cells.length) rows.push(`<tr>${cells.join("")}</tr>`);
      }
      if (rows.length) out.push(`<div class="doc-table-wrap"><table class="doc-table">${rows.join("")}</table></div>`);
    } else {
      const pHtml = renderParagraph(block);
      if (pHtml) out.push(pHtml);
    }
  }

  return out.length ? out.join("\n") : "<p>（文档内容为空）</p>";
}

export function convertPlainOrMarkdownToHtml(text, ext = ".txt") {
  const raw = String(text || "");
  if (ext === ".csv") {
    const lines = raw.split(/\r?\n/).filter((l) => l.trim());
    const rows = lines.slice(0, 300).map((line, idx) => {
      const cols = line.split(",").map((c) => (idx === 0 ? `<th>${escHtml(c.trim())}</th>` : `<td>${escHtml(c.trim())}</td>`));
      return `<tr>${cols.join("")}</tr>`;
    });
    return `<div class="doc-table-wrap"><table class="doc-table">${rows.join("")}</table></div>`;
  }
  if (ext === ".md") {
    return raw
      .split(/\r?\n/)
      .map((line) => {
        if (/^###\s+/.test(line)) return `<h4>${escHtml(line.replace(/^###\s+/, ""))}</h4>`;
        if (/^##\s+/.test(line)) return `<h3>${escHtml(line.replace(/^##\s+/, ""))}</h3>`;
        if (/^#\s+/.test(line)) return `<h2>${escHtml(line.replace(/^#\s+/, ""))}</h2>`;
        if (/^[-*]\s+/.test(line)) return `<p>• ${escHtml(line.replace(/^[-*]\s+/, ""))}</p>`;
        if (!line.trim()) return "";
        return `<p>${escHtml(line).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")}</p>`;
      })
      .filter(Boolean)
      .join("\n");
  }
  return `<pre class="doc-pre">${escHtml(raw)}</pre>`;
}
