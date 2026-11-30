const iconPaths = {
  study: "M4 5h7a3 3 0 0 1 3 3v12a3 3 0 0 0-3-3H4z M14 8a3 3 0 0 1 3-3h3v12h-3a3 3 0 0 0-3 3",
  books: "M4 4h5v16H4z M9 4h5v16H9z M15 5l4-1 4 15-4 1z M5 8h3m2 0h3",
  settings: "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M10 3h4l.7 3 2 .9 2.6-1.5 2 3.4-2.1 2v2.4l2.1 2-2 3.4-2.6-1.5-2 .9-.7 3h-4l-.7-3-2-.9-2.6 1.5-2-3.4 2.1-2v-2.4l-2.1-2 2-3.4 2.6 1.5 2-.9z",
  link: "M10 13a3.5 3.5 0 0 0 5 .1l4-4a3.5 3.5 0 0 0-5-5l-2.3 2.3 M14 11a3.5 3.5 0 0 0-5-.1l-4 4a3.5 3.5 0 0 0 5 5l2.3-2.3",
  plus: "M12 5v14m-7-7h14",
  close: "m6 6 12 12M18 6 6 18",
  compose: "M12 5H5v14h14v-7 M10 14l1-4 7.2-7.2a1.4 1.4 0 0 1 2 2L13 12z",
  menu: "M4 6h16M4 12h16M4 18h16",
  chat: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-5a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2z M7 9h10m-10 4h7",
  pin: "M12 22s7-6.2 7-13a7 7 0 0 0-14 0c0 6.8 7 13 7 13z M12 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  attach: "M8 12.5l6-6a3 3 0 0 1 4.2 4.2l-8.6 8.6a4.8 4.8 0 0 1-6.8-6.8l9.2-9.2 M8 12.5a1.3 1.3 0 0 0 1.9 1.9l6.2-6.2",
  tune: "M4 6h4m4 0h8M4 12h10m4 0h2M4 18h3m4 0h9 M10 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z M16 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z M9 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  concept: "M9 19h6m-5 3h4M8 15c0-1.6-3-2.8-3-6a7 7 0 0 1 14 0c0 3.2-3 4.4-3 6l-1 1H9z M12 16v-5l-2-2m2 2 2-2",
  proof: "M5 5h4v4H5z M15 15h4v4h-4z M9 7h8v8 M5 14h4m-4 4h4",
  edit: "M4 5h11M4 9h8M4 13h5m-5 4h4 M11 18l.8-3.5 6.4-6.4a1.5 1.5 0 0 1 2.1 2.1l-6.4 6.4z",
  exercise: "M5 5h14v14H5z M8 9h2m4 0h2M8 15h2m4 0h2 M12 3v2m0 14v2M3 12h2m14 0h2",
  pdf: "M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6",
  trash: "M4 7h16M9 7V4h6v3 M6 7l1 13h10l1-13 M10 10v7m4-7v7",
  search: "M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12z m4.5 10.5 5 5",
  copy: "M8 8h12v12H8z M16 8V4H4v12h4",
  save: "M5 4h12l2 2v14H5z M9 4v6h6V4 M8 20v-6h8v6",
  upload: "M4 16v4h16v-4 M12 15V4m-4 4 4-4 4 4",
};

export const skills = [
  { id: "concept-explanation", label: "概念解释", icon: "concept", summary: "理解定义与定理的由来", placeholder: "哪个概念或定义让你困惑？" },
  { id: "proof-analysis", label: "证明分析", icon: "proof", summary: "理清证明里的关键一步", placeholder: "粘贴证明，或指出你想弄懂的那一步…" },
  { id: "language-refinement", label: "翻译与润色", icon: "edit", summary: "整理文字，保留数学原意", placeholder: "粘贴数学原文，写下要翻译或整理的部分…" },
  { id: "problem-tutoring", label: "习题辅导", icon: "exercise", summary: "按你的思路给出提示", placeholder: "输入题目和已有思路，或附上题目图片…" },
];

export const roles = new Map([
  ["teacher_material", "教师材料"],
  ["primary_textbook", "主教材"],
  ["supplementary_textbook", "补充教材"],
]);

export const $ = (id) => document.getElementById(id);

export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== null && value !== undefined) node.setAttribute(name, value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", iconPaths[name]);
  svg.append(path);
  return svg;
}

export function fillIcons(root) {
  for (const item of root.querySelectorAll("[data-icon]")) {
    if (!item.firstChild) item.append(icon(item.dataset.icon));
  }
}

export function button(label, styles, action, iconName) {
  const node = element("button", { class: styles, type: "button" }, iconName && icon(iconName), label);
  node.addEventListener("click", action);
  return node;
}

export function link(label, url, styles) {
  return element("a", { href: url, target: "_blank", rel: "noopener noreferrer", class: styles }, label);
}

export function field(label, control, note) {
  return element("label", { class: "field" }, label, control, note && element("small", { class: "field-note" }, note));
}

export function option(label, value) {
  return element("option", { value }, label);
}

export function dateLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(date);
}

function findClosing(source, delimiter, start) {
  let index = source.indexOf(delimiter, start);
  while (index !== -1) {
    let escapes = 0;
    for (let at = index - 1; source[at] === "\\"; at--) escapes++;
    if (escapes % 2 === 0) return index;
    index = source.indexOf(delimiter, index + delimiter.length);
  }
  return -1;
}

function inlineMath(state, silent) {
  const { src, pos } = state;
  const delimiters = [["$$", "$$"], ["$", "$"], ["\\(", "\\)"], ["\\[", "\\]"]];
  const pair = delimiters.find(([open]) => src.startsWith(open, pos));
  if (!pair) return false;
  const [open, close] = pair;
  const start = pos + open.length;
  const finish = findClosing(src, close, start);
  if (finish <= start || finish + close.length > state.posMax) return false;
  const content = src.slice(start, finish);
  if (open === "$" && (/^\s|\s$|\n/.test(content) || /\d/.test(src[finish + 1] || ""))) return false;
  if (!silent) {
    const token = state.push("math_inline", "", 0);
    token.content = content;
    token.markup = open;
  }
  state.pos = finish + close.length;
  return true;
}

function blockMath(state, startLine, endLine, silent) {
  const first = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]);
  const opener = first.startsWith("$$") ? "$$" : first.startsWith("\\[") ? "\\[" : null;
  if (!opener) return false;
  const closer = opener === "$$" ? "$$" : "\\]";
  const lines = [];
  for (let line = startLine; line < endLine; line++) {
    let text = line === startLine ? first.slice(2) : state.src.slice(state.bMarks[line], state.eMarks[line]);
    const finish = findClosing(text, closer, 0);
    if (finish !== -1) {
      if (text.slice(finish + 2).trim()) return false;
      if (silent) return true;
      text = text.slice(0, finish);
      lines.push(text);
      const token = state.push("math_block", "", 0);
      token.content = lines.join("\n").trim();
      token.map = [startLine, line + 1];
      state.line = line + 1;
      return true;
    }
    lines.push(text);
  }
  return false;
}

function formula(token, displayMode) {
  return globalThis.katex.renderToString(token.content, {
    displayMode, trust: false, throwOnError: false, maxExpand: 500, maxSize: 30,
  });
}

let parser;

export function markdown(text) {
  const node = element("div", { class: "markdown" });
  if (!globalThis.markdownit || !globalThis.katex) {
    node.textContent = text;
    return node;
  }
  if (!parser) {
    parser = globalThis.markdownit({ html: false, breaks: true });
    parser.inline.ruler.before("escape", "math_inline", inlineMath);
    parser.block.ruler.before("fence", "math_block", blockMath, { alt: ["paragraph", "reference", "blockquote", "list"] });
    parser.renderer.rules.math_inline = (tokens, i) => formula(tokens[i], tokens[i].markup.length > 1 && tokens[i].markup !== "\\(");
    parser.renderer.rules.math_block = (tokens, i) => `<div class="math-block">${formula(tokens[i], true)}</div>\n`;
    parser.renderer.rules.image = (tokens, i) => parser.utils.escapeHtml(tokens[i].content);
    parser.renderer.rules.link_open = (tokens, i, options, _env, renderer) => {
      tokens[i].attrSet("rel", "noopener noreferrer");
      tokens[i].attrSet("target", "_blank");
      return renderer.renderToken(tokens, i, options);
    };
  }
  // Raw HTML and external Markdown images are disabled. KaTeX runs with trust off.
  node.innerHTML = parser.render(text);
  for (const table of node.querySelectorAll("table")) {
    const wrapper = element("div", { class: "table-wrap" });
    table.before(wrapper);
    wrapper.append(table);
  }
  return node;
}

export function drawPlot(canvas) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const gap = 22;
  const center = width * .54;
  const axis = height * .61;
  ctx.strokeStyle = "rgba(204, 245, 223, .15)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = center % gap; x < width; x += gap) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = axis % gap; y < height; y += gap) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = "rgba(207, 250, 226, .38)";
  ctx.moveTo(0, axis);
  ctx.lineTo(width, axis);
  ctx.moveTo(center, 0);
  ctx.lineTo(center, height);
  ctx.stroke();
  for (const [shift, color] of [[.58, "#90c8aa76"], [0, "#b9edcf"]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    for (let pixel = 0; pixel <= width; pixel += 2) {
      const x = (pixel - center) / (width / 7);
      const y = axis - Math.exp(-.63 * (x - shift) ** 2) * height * .43;
      if (pixel === 0) ctx.moveTo(pixel, y);
      else ctx.lineTo(pixel, y);
    }
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.fillStyle = "#e1c083";
  ctx.arc(center, axis - height * .43, 3, 0, Math.PI * 2);
  ctx.fill();
  if (width > 165) {
    ctx.fillStyle = "#d4eee0c9";
    ctx.font = "italic 16px Georgia";
    ctx.fillText("y = e⁻ˣ²", Math.min(center + 17, width - 70), height * .23);
  }
}
