import { encodeImage, endpoint, request, uploadPDF } from "./net.js";
import { $, button, dateLabel, drawPlot, element, field, fillIcons, icon, link, markdown, option, roles, skills } from "./view.js";

const pages = { study: "学习空间", library: "教材库", settings: "课程设置" };
const MiB = 1024 * 1024;
const state = {
  page: "study", workspace: null, course: null, history: null,
  courseId: null, sessionId: null, pending: null, credential: "", model: "",
  role: "", materialQuery: "", drafts: new Map(),
};
let navigation = 0;
let toastTimer;
let submitDialog;
let dialogBusy = false;

function stored(name, value) {
  try {
    if (value === undefined) return sessionStorage.getItem(`mla.${name}`);
    sessionStorage.setItem(`mla.${name}`, value || "");
  } catch {
    // Selection persistence is optional in restricted browser sessions.
  }
  return null;
}

function toast(message, error = false) {
  const notice = $("notice");
  clearTimeout(toastTimer);
  notice.textContent = message;
  notice.classList.toggle("error", error);
  notice.hidden = false;
  toastTimer = setTimeout(() => { notice.hidden = true; }, error ? 7500 : 3500);
}

function setMenu(open) {
  $("sidebar").classList.toggle("open", open);
  $("nav-scrim").hidden = !open;
  $("open-menu").setAttribute("aria-expanded", String(open));
  if (open) $("close-menu").focus();
}

function readPage() {
  const hash = location.hash.slice(1);
  return Object.hasOwn(pages, hash) ? hash : "study";
}

function goStudy() {
  state.page = "study";
  if (location.hash !== "#study") window.history.pushState(null, "", "#study");
}

function sessionURL(course = state.courseId, session = state.sessionId) {
  return endpoint("courses", course, "sessions", session);
}

function getDraft(session = state.sessionId) {
  if (!state.drafts.has(session)) {
    state.drafts.set(session, {
      text: "", skill: "", files: [], error: "", query: "", limit: 4,
      compare: false, supplementary: false, refine: false, help: "",
    });
  }
  return state.drafts.get(session);
}

function clearDraft(session) {
  for (const attachment of getDraft(session).files) URL.revokeObjectURL(attachment.url);
  state.drafts.delete(session);
}

function connected() {
  return Boolean(state.credential || state.workspace?.environment_token);
}

function connectionLabels() {
  $("connection-label").textContent = state.credential ? "本页已填写令牌" : state.workspace?.environment_token ? "使用本机令牌" : "待填写令牌";
  $("top-model-label").textContent = connected() ? "模型设置" : "设置令牌";
}

function renderShell() {
  $("page-label").textContent = pages[state.page];
  $("active-course").textContent = state.course?.course.course_name || "我的课程";
  document.title = `${pages[state.page]} · 数学学习助手`;
  for (const item of document.querySelectorAll("nav [data-page]")) {
    if (item.dataset.page === state.page) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  const courses = state.workspace?.courses || [];
  const select = $("course-select");
  select.replaceChildren(...(courses.length ? courses.map((course) => option(course.course_name, course.course_id)) : [option("暂无课程", "")]));
  select.value = state.courseId || "";
  select.disabled = !courses.length;
  $("new-session").disabled = !state.course;
  const sessions = state.course?.sessions || [];
  $("sessions").replaceChildren(...sessions.map((session) => {
    const active = session.session_id === state.sessionId;
    const item = button(element("span", {}, session.session_title), "session-button", () => {
      setMenu(false);
      goStudy();
      safelyOpen(state.courseId, session.session_id);
    }, "chat");
    item.title = session.session_title;
    if (active) item.setAttribute("aria-current", "true");
    return element("li", {}, item);
  }));
  if (!sessions.length) $("sessions").append(element("li", { class: "session-empty" }, "暂无学习会话"));
  connectionLabels();
}

function emptyPage(title, description, action, label, iconName) {
  return element("div", { class: "page" }, element("section", { class: "panel empty-panel" },
    element("span", { class: "material-icon" }, icon(iconName)), element("h2", {}, title),
    element("p", {}, description), button(label, "button primary", action, "plus"),
  ));
}

function render() {
  renderShell();
  const main = $("main");
  main.setAttribute("aria-busy", "false");
  if (!state.course) {
    main.replaceChildren(emptyPage("创建你的第一门课程", "把教材、学习进度和对话放在同一个课程里。", newCourseDialog, "新建课程", "books"));
    return;
  }
  if (state.page === "study" && !state.history) {
    main.replaceChildren(emptyPage("开始一个学习会话", "给会话起个名字，再开始提问、读教材或做题。", newSessionDialog, "新建会话", "chat"));
    return;
  }
  main.replaceChildren($(`${state.page}-template`).content.cloneNode(true));
  fillIcons(main);
  if (state.page === "study") renderStudy();
  if (state.page === "library") renderLibrary();
  if (state.page === "settings") renderSettings();
}

async function openCourse(courseId, selectedSession) {
  const revision = ++navigation;
  state.courseId = courseId;
  state.sessionId = selectedSession || null;
  state.course = null;
  state.history = null;
  renderShell();
  const main = $("main");
  main.setAttribute("aria-busy", "true");
  main.replaceChildren(element("div", { class: "initial-state" }, element("span", { class: "spinner" }), "正在读取课程…"));
  if (!courseId) {
    render();
    return;
  }
  const course = await request(endpoint("courses", courseId));
  if (revision !== navigation) return;
  const saved = selectedSession || stored(`session.${courseId}`);
  const sessions = course.sessions;
  const id = sessions.find((session) => session.session_id === saved)?.session_id || sessions[0]?.session_id || null;
  const history = id ? await request(sessionURL(courseId, id)) : null;
  if (revision !== navigation) return;
  Object.assign(state, { course, history, sessionId: id });
  stored("course", courseId);
  if (id) stored(`session.${courseId}`, id);
  render();
}

async function refreshWorkspace(preferred = state.courseId, session = state.sessionId) {
  state.workspace = await request(endpoint("workspace"));
  const courses = state.workspace.courses;
  const course = courses.find((c) => c.course_id === preferred) || courses[0];
  await openCourse(course?.course_id || null, course?.course_id === preferred ? session : null);
}

function loadError(error, retry) {
  const main = $("main");
  main.setAttribute("aria-busy", "false");
  main.replaceChildren(emptyPage("无法打开学习空间", error.message, retry, "重试", "books"));
}

function safelyOpen(course, session) {
  if (course !== state.courseId) {
    state.role = "";
    state.materialQuery = "";
  }
  const expected = navigation + 1;
  openCourse(course, session).catch((error) => {
    if (expected === navigation) loadError(error, () => safelyOpen(course, session));
  });
}

function dialog({ title, action, contents, submit = "保存", danger = false }) {
  const modal = $("dialog");
  if (modal.open) return;
  $("dialog-title").textContent = title;
  $("dialog-body").replaceChildren(...contents);
  $("dialog-error").hidden = true;
  $("submit-dialog").textContent = submit;
  $("submit-dialog").classList.toggle("danger", danger);
  submitDialog = action;
  modal.showModal();
  const first = $("dialog-body").querySelector("input:not([type=file]), textarea, select");
  (first || $("cancel-dialog")).focus();
}

function newCourseDialog() {
  dialog({ title: "新建课程", submit: "创建课程", contents: [field("课程名称", element("input", { name: "name", required: "", maxlength: 120, placeholder: "例如：概率论" }))],
    action: async (data) => {
      const result = await request(endpoint("courses"), { method: "POST", body: Object.fromEntries(data) });
      goStudy();
      await refreshWorkspace(result.course_id, null);
      toast("课程已创建，可以新建会话或上传教材。");
    },
  });
}

function newSessionDialog() {
  const course = state.courseId;
  if (!course) return;
  dialog({ title: "新建学习会话", submit: "创建会话", contents: [field("会话名称", element("input", { name: "title", required: "", maxlength: 120, placeholder: "例如：复习条件期望" }))],
    action: async (data) => {
      const result = await request(endpoint("courses", course, "sessions"), { method: "POST", body: Object.fromEntries(data) });
      goStudy();
      await openCourse(course, result.session_id);
      toast("学习会话已创建。");
    },
  });
}

function connectionDialog() {
  const password = element("input", { name: "key", type: "password", maxlength: 2048, autocomplete: "new-password", placeholder: "输入华东师大 API 令牌" });
  password.value = state.credential;
  const model = element("input", { name: "model", required: "", maxlength: 150, autocomplete: "off", spellcheck: "false" });
  model.value = state.model || state.workspace?.model || "ecnu-max";
  dialog({ title: "ChatECNU 连接", submit: "应用设置", contents: [
    field("华东师大 API 令牌", password, state.workspace?.environment_token ? "留空会使用本机令牌。网页输入仅保留在此标签页。" : "令牌只保留在此页面，刷新或关闭后需重新填写。"),
    field("模型", model),
  ], action: async (data) => {
    const key = data.get("key").trim();
    const model = data.get("model").trim();
    if (!model || /[^\x21-\x7e]/.test(model) || /[^\x21-\x7e]/.test(key)) throw new Error("请检查令牌与模型名称，去掉空格或多余字符。");
    state.credential = key;
    state.model = model;
    password.value = "";
    connectionLabels();
    if ($("composer")) updateComposer();
    toast(connected() ? "本页已应用 ChatECNU 设置。" : "本页令牌已清除。");
  } });
}

function progressDialog() {
  const { session } = state.history;
  const url = sessionURL();
  const task = element("textarea", { name: "task", rows: 5, maxlength: 12000, placeholder: "记录正在做的题目、已验证的步骤或卡住的位置" });
  task.value = session.current_task;
  dialog({ title: "学习进度", contents: [
    field("当前章节或定理", element("input", { name: "location", value: session.current_location, maxlength: 500 })),
    field("当前题目或学习任务", task, "在同一会话中切换学习方式时，仍会参考这份进度。"),
  ], action: async (data) => {
    const form = Object.fromEntries(data);
    await request(url, { method: "PUT", body: form });
    Object.assign(session, { current_location: form.location, current_task: form.task });
    if ($("session-summary")) renderContext();
    toast("学习进度已保存。");
  } });
}

function confirmAction(title, description, submit, action) {
  dialog({ title, submit, action, danger: true, contents: [element("p", {}, description)] });
}

function clearConversation() {
  const { courseId, sessionId, history } = state;
  confirmAction("清空当前会话", `将清空「${history.session.session_title}」中的消息、图片和学习进度。`, "清空会话", async () => {
    await request(`${sessionURL(courseId, sessionId)}/messages`, { method: "DELETE" });
    clearDraft(sessionId);
    await openCourse(courseId, sessionId);
    toast("当前会话已清空。");
  });
}

function renderContext() {
  const { session } = state.history;
  $("study-subtitle").textContent = session.session_title;
  $("session-summary").replaceChildren(
    element("dt", {}, "学习位置"), element("dd", {}, session.current_location || "未添加"),
    element("dt", {}, "当前任务"), element("dd", { class: "task-summary" }, session.current_task || "未添加"),
  );
  $("source-summary").replaceChildren(...[...roles].map(([key, label]) => {
    const count = state.course.materials.filter((m) => m.role === key && m.indexing_status === "ready").length;
    return element("li", {}, label, element("span", { class: "source-count", title: "可检索数量" }, String(count)));
  }));
}

function renderStudy() {
  renderContext();
  $("progress-button").onclick = $("edit-progress").onclick = progressDialog;
  $("clear-session").onclick = clearConversation;
  $("more-messages").onclick = loadEarlier;
  $("mode").append(option("自动选择", ""));
  for (const skill of skills) {
    const choice = option(skill.label, skill.id);
    choice.disabled = !state.workspace.skills[skill.id];
    $("mode").append(choice);
    const card = element("button", { class: "skill-card", type: "button", "aria-pressed": "false", "data-skill": skill.id },
      element("span", { class: `skill-icon ${skill.id}` }, icon(skill.icon)), element("strong", {}, skill.label), element("small", {}, skill.summary));
    card.onclick = () => {
      getDraft().skill = skill.id;
      getDraft().help = "";
      updateComposer();
      $("question").focus({ preventScroll: true });
    };
    $("skill-grid").append(card);
  }
  $("mode").onchange = (event) => {
    getDraft().skill = event.target.value;
    getDraft().help = "";
    updateComposer();
  };
  $("turn-options").onclick = optionsDialog;
  $("add-images").onclick = () => $("image-input").click();
  $("image-input").onchange = (event) => {
    attachImages([...event.target.files]);
    event.target.value = "";
  };
  $("tutoring-level").onchange = (event) => { getDraft().help = event.target.value; };
  const question = $("question");
  question.oninput = () => {
    getDraft().text = question.value;
    updateSend();
  };
  question.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
      event.preventDefault();
      if (!$("send").disabled) $("composer").requestSubmit();
    }
  });
  question.addEventListener("paste", (event) => {
    const files = [...(event.clipboardData?.files || [])];
    if (files.length) {
      event.preventDefault();
      attachImages(files);
    }
  });
  $("composer").addEventListener("dragover", (event) => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  });
  $("composer").addEventListener("drop", (event) => {
    if (event.dataTransfer.files.length) {
      event.preventDefault();
      attachImages([...event.dataTransfer.files]);
    }
  });
  $("composer").onsubmit = sendTurn;
  renderMessages();
  updateComposer();
}

function currentPending() {
  return state.pending?.session === state.sessionId;
}

function updateSend() {
  const draft = getDraft();
  $("send").disabled = Boolean(state.pending) || !(draft.text.trim() || draft.files.length);
  $("send").textContent = currentPending() ? "处理中" : "发送";
}

function updateComposer() {
  const draft = getDraft();
  const active = currentPending();
  const chosen = skills.find((skill) => skill.id === draft.skill);
  $("question").value = draft.text;
  $("question").placeholder = chosen?.placeholder || "输入数学问题，或粘贴要翻译和整理的内容…";
  $("question").readOnly = active;
  $("mode").value = draft.skill;
  for (const card of $("skill-grid").children) {
    card.disabled = active || !state.workspace.skills[card.dataset.skill];
    card.setAttribute("aria-pressed", String(card.dataset.skill === draft.skill));
  }
  $("mode").disabled = $("add-images").disabled = $("turn-options").disabled = active;
  $("tutoring-row").hidden = draft.skill !== "problem-tutoring";
  $("tutoring-level").value = draft.help;
  $("tutoring-level").disabled = active;
  $("pending-turn").hidden = !active;
  $("composer-feedback").hidden = !draft.error;
  $("composer-feedback").textContent = draft.error;
  $("turn-options").setAttribute("aria-pressed", String(Boolean(draft.query || draft.compare || draft.supplementary || draft.refine || draft.limit !== 4)));
  let note = "可粘贴或附上多张页面图片。";
  if (!connected()) note = "填写 ChatECNU 令牌后即可发送。";
  else if (draft.files.length && !draft.compare) note = "图片将直接交给模型阅读。";
  else if (draft.compare) note = "本轮将对照主教材。";
  $("composer-note").textContent = note;
  $("attached-files").hidden = !draft.files.length;
  $("attached-files").replaceChildren(...draft.files.map((attachment, i) => {
    const remove = button("", "icon-button", () => {
      URL.revokeObjectURL(attachment.url);
      draft.files.splice(i, 1);
      if (!draft.files.length) draft.compare = false;
      draft.error = "";
      updateComposer();
    }, "close");
    remove.setAttribute("aria-label", `移除 ${attachment.file.name}`);
    remove.disabled = active;
    return element("div", { class: "attachment" }, element("img", { src: attachment.url, alt: "" }), element("span", { title: attachment.file.name }, attachment.file.name), remove);
  }));
  updateSend();
}

function attachImages(files) {
  if (currentPending()) return;
  const draft = getDraft();
  const errors = [];
  let total = draft.files.reduce((sum, attachment) => sum + attachment.file.size, 0);
  for (let file of files) {
    if (!/\.(png|jpe?g|webp)$/i.test(file.name)) {
      const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[file.type];
      if (!extension) { errors.push("请添加 PNG、JPG 或 WEBP 图片。"); continue; }
      file = new File([file], `页面图片-${draft.files.length + 1}.${extension}`, { type: file.type });
    }
    if (!file.size || file.size > 20 * MiB) { errors.push("每张图片需小于或等于 20 MiB。"); continue; }
    if (total + file.size > 40 * MiB) { errors.push("本轮图片合计不能超过 40 MiB。"); continue; }
    total += file.size;
    draft.files.push({ file, url: URL.createObjectURL(file) });
  }
  draft.error = [...new Set(errors)].join(" ");
  if (draft.files.length) draft.supplementary = false;
  updateComposer();
}

function checkbox(name, label, note, checked, disabled = false) {
  const control = element("input", { name, type: "checkbox" });
  control.checked = checked;
  control.disabled = disabled;
  return element("label", { class: "toggle-label" }, control, element("span", {}, label, element("small", {}, note)));
}

function optionsDialog() {
  const draft = getDraft();
  const hasImages = Boolean(draft.files.length);
  const canSupplement = state.history.prior_primary && !hasImages;
  dialog({ title: "本轮参考资料与回答", contents: [
    field("检索关键词（选填）", element("input", { name: "query", value: draft.query, maxlength: 1500, placeholder: "例如：条件期望 · 第 3 节" })),
    field("每种检索来源的片段数", element("select", { name: "limit" }, ...[3, 4, 5].map((limit) => element("option", { selected: limit === draft.limit ? "" : null, value: limit }, `${limit} 个片段`)))),
    checkbox("compare", "将附图与主教材对照", hasImages ? "选中后会同时检索主教材。" : "添加图片后可用。", draft.compare, !hasImages),
    checkbox("supplementary", "本轮可用补充教材", canSupplement ? "在已有主教材解释的基础上补充。" : hasImages ? "附图请求可以对照主教材。" : "本会话已有主教材解释后可用。", draft.supplementary, !canSupplement),
    checkbox("refine", "回答后再润色", "会增加一次模型调用，可以查看润色前的回答。", draft.refine, draft.skill === "language-refinement"),
  ], action: async (data) => {
    Object.assign(draft, { query: data.get("query"), limit: Number(data.get("limit")), compare: data.has("compare"), supplementary: data.has("supplementary"), refine: data.has("refine") });
    updateComposer();
  } });
}

async function sendTurn(event) {
  event.preventDefault();
  const draft = getDraft();
  if (state.pending || !(draft.text.trim() || draft.files.length)) return;
  if (!connected()) { connectionDialog(); return; }
  const course = state.courseId;
  const session = state.sessionId;
  const { credential, model } = state;
  state.pending = { session };
  draft.error = "";
  updateComposer();
  try {
    const body = {
      question: draft.text.trim(), skill: draft.skill || null,
      images: await Promise.all(draft.files.map(({ file }) => encodeImage(file))),
      allow_supplementary: draft.supplementary, compare_images: draft.compare,
      query: draft.query, limit: draft.limit, refine_answer: draft.refine,
      help_level: draft.skill === "problem-tutoring" ? draft.help : "",
    };
    const response = await request(`${sessionURL(course, session)}/messages`, { method: "POST", body, key: credential, model });
    for (const attachment of draft.files) URL.revokeObjectURL(attachment.url);
    Object.assign(draft, { text: "", files: [], compare: false, supplementary: false, help: "", refine: false });
    if (session === state.sessionId && state.history) {
      state.history = response;
      if ($("messages")) renderMessages();
    } else toast("已在原学习会话中保存回答。");
  } catch (error) {
    draft.error = error.message;
    if (session !== state.sessionId || !$("composer")) toast(error.message, true);
  } finally {
    state.pending = null;
    if ($("composer")) updateComposer();
  }
}

function showDetails(title, body) {
  return element("details", {}, element("summary", {}, title), body);
}

function saveMarkdown(text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const anchor = element("a", { href: url, download: "数学笔记.md" });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function renderMessage(message) {
  const isUser = message.role === "user";
  const record = message.record || {};
  const used = (record.skills || []).map(({ name }) => skills.find((skill) => skill.id === name)?.label).filter(Boolean);
  const header = element("header", { class: "message-heading" },
    isUser ? null : element("span", { class: "brand-mark", "aria-hidden": "true" }, "∑"),
    element("strong", {}, isUser ? "你" : "学习助手"),
    used.length > 0 && !isUser ? element("span", { class: "skill-tag" }, used.join(" · ")) : null,
    element("time", { class: "message-time", datetime: message.created_at }, dateLabel(message.created_at)),
  );
  const body = isUser ? element("div", { class: "message-text" }, message.content) : markdown(message.content);
  const card = element("article", { class: `message ${isUser ? "user" : "assistant"}` }, header, body);
  if (message.image_count) {
    const images = element("div", { class: "message-files" });
    for (let i = 0; i < message.image_count; i++) {
      const url = `${sessionURL()}/images/${message.message_id}/${i}`;
      images.append(link(element("img", { src: url, loading: "lazy", alt: `附件图片 ${i + 1}` }), url));
    }
    card.append(images);
  }
  if (isUser) return card;
  const sources = record.sources || [];
  if (sources.length) {
    const details = element("div");
    sources.forEach((source, i) => {
      const sourceLabel = `[S${i + 1}] ${source.title} · PDF 第 ${source.page} 页`;
      const available = state.course.materials.some((m) => m.material_id === source.material_id);
      const title = available ? link(sourceLabel, `${endpoint("courses", state.courseId, "materials", source.material_id, "file")}#page=${source.page}`) : element("span", {}, sourceLabel);
      details.append(element("section", { class: "citation" }, title,
        element("div", {}, element("small", {}, `${roles.get(source.role) || "课程资料"} · ${source.original_filename}`)),
        element("p", {}, source.content),
      ));
    });
    card.append(showDetails(`教材来源（${sources.length}）`, details));
  } else if (record.retrieval?.length) {
    card.append(element("p", { class: "message-notice" }, "本次关键词检索没有匹配到教材片段。"));
  }
  if (record.original_answer) card.append(showDetails("查看润色前回答", markdown(record.original_answer)));
  if (record.refinement?.status === "failed") card.append(element("p", { class: "message-notice" }, "本轮润色未完成，已保留原回答。"));
  const actions = element("div", { class: "message-actions" },
    button("复制", "message-action", async () => {
      try { await navigator.clipboard.writeText(message.content); toast("已复制回答。"); }
      catch { toast("无法访问剪贴板，可以下载 Markdown。", true); }
    }, "copy"),
    button("下载 Markdown", "message-action", () => saveMarkdown(message.content), "save"),
  );
  card.append(actions);
  if (Object.keys(record).length) {
    const { answer: _answer, original_answer: _original, ...log } = record;
    card.append(showDetails("本轮执行记录", element("pre", {}, JSON.stringify(log, null, 2))));
  }
  return card;
}

function renderMessages() {
  const { messages, has_more: hasMore } = state.history;
  const list = $("messages");
  $("welcome").hidden = $("skill-grid").hidden = Boolean(messages.length);
  $("conversation").hidden = !messages.length;
  $("more-messages").hidden = !hasMore;
  list.replaceChildren(...messages.map(renderMessage));
  if (messages.length) requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
  else drawPlot($("welcome-plot"));
}

async function loadEarlier() {
  const scope = sessionURL();
  const control = $("more-messages");
  control.disabled = true;
  try {
    const first = state.history.messages[0].message_id;
    const page = await request(`${scope}?before=${first}`);
    if (scope !== sessionURL() || control !== $("more-messages")) return;
    const list = $("messages");
    const pinned = list.scrollHeight - list.scrollTop;
    state.history.messages.unshift(...page.messages);
    state.history.has_more = page.has_more;
    list.prepend(...page.messages.map(renderMessage));
    list.scrollTop = list.scrollHeight - pinned;
    control.hidden = !page.has_more;
  } catch (error) { toast(error.message, true); }
  finally { control.disabled = false; }
}

function renderLibrary() {
  $("upload-pdf").onclick = uploadDialog;
  $("material-search").value = state.materialQuery;
  $("material-search").oninput = (event) => {
    state.materialQuery = event.target.value;
    renderMaterials();
  };
  renderMaterials();
}

async function refreshMaterials(course) {
  const updated = await request(endpoint("courses", course));
  if (state.courseId === course && state.course) {
    state.course.materials = updated.materials;
    if ($("material-list")) renderMaterials();
    if ($("source-summary")) renderContext();
  }
}

function renderMaterials() {
  const all = state.course.materials;
  $("material-filters").replaceChildren(...[["", "全部"], ...roles].map(([role, label]) => {
    const control = button(label, "filter", () => {
      state.role = role;
      renderMaterials();
      $("material-filters").querySelector('[aria-pressed="true"]').focus();
    });
    control.setAttribute("aria-pressed", String(role === state.role));
    return control;
  }));
  const lookup = state.materialQuery.trim().toLowerCase();
  const materials = all.filter((m) => (!state.role || m.role === state.role) && `${m.title} ${m.original_filename}`.toLowerCase().includes(lookup));
  const list = $("material-list");
  if (!materials.length) {
    list.replaceChildren(element("section", { class: "panel empty-panel" },
      element("span", { class: "material-icon" }, icon("books")),
      element("h2", {}, all.length ? "没有符合筛选条件的教材" : "教材库还没有资料"),
      all.length ? null : button("上传 PDF", "button primary", uploadDialog, "plus"),
    ));
    return;
  }
  list.replaceChildren(...materials.map(renderMaterial));
}

function renderMaterial(material) {
  const course = state.courseId;
  const route = endpoint("courses", course, "materials", material.material_id);
  const status = material.indexing_status;
  const statusLabel = { ready: "可检索", failed: "索引失败", indexing: "等待或正在索引" }[status] || status;
  const pieces = [roles.get(material.role), material.original_filename];
  if (material.page_count) pieces.push(`${material.page_count} 页`);
  if (material.empty_pages) pieces.push(`${material.empty_pages} 页无文字层`);
  const info = element("div", { class: "material-info" },
    element("h2", {}, material.title), element("p", { class: "material-meta" }, pieces.join(" · ")),
    element("span", { class: `material-status ${status}` }, statusLabel),
    material.error && element("p", { class: "material-error" }, material.error),
  );
  const controls = element("div", { class: "material-actions" }, link("打开 PDF", `${route}/file`, "button secondary small"));
  if (status !== "ready") {
    const retry = button("重试索引", "button secondary small", async () => {
      retry.disabled = true;
      retry.textContent = "正在索引…";
      try {
        await request(`${route}/retry`, { method: "POST" });
        toast("教材已重新索引。");
      } catch (error) { toast(error.message, true); }
      finally {
        retry.disabled = false;
        retry.textContent = "重试索引";
        refreshMaterials(course).catch((error) => toast(error.message, true));
      }
    });
    controls.append(retry);
  }
  const remove = button("移除", "button subtle-danger small", () => confirmAction("移除教材", `将移除新版教材库中的「${material.title}」和它的检索索引。`, "移除教材", async () => {
    await request(route, { method: "DELETE" });
    await refreshMaterials(course);
    toast("教材已移除。");
  }));
  controls.append(remove);
  return element("article", { class: "panel material" }, element("span", { class: "material-icon" }, icon("pdf")), info, controls);
}

function uploadDialog() {
  const course = state.courseId;
  let file;
  const limit = state.workspace.pdf_limit;
  const input = element("input", { type: "file", accept: "application/pdf,.pdf", class: "sr-only", tabindex: -1, "aria-label": "选择 PDF" });
  const title = element("input", { name: "title", maxlength: 260, placeholder: "留空则使用文件名" });
  const fileLabel = element("strong", {}, "选择或拖入 PDF");
  const drop = button(element("span", {}, fileLabel), "dropzone", () => input.click(), "upload");
  drop.append(element("small", {}, `单份最大 ${limit} MiB`));
  const progress = element("progress", { class: "upload-progress", max: "1", hidden: "", "aria-label": "上传进度" });
  const status = element("p", { class: "field-note", role: "status", hidden: "" });
  const choose = (selected) => {
    if (!selected || dialogBusy) return;
    file = selected;
    fileLabel.textContent = selected.name;
    $("dialog-error").hidden = true;
  };
  input.onchange = () => choose(input.files[0]);
  drop.ondragover = (event) => { event.preventDefault(); drop.classList.add("drag-over"); };
  drop.ondragleave = () => drop.classList.remove("drag-over");
  drop.ondrop = (event) => { event.preventDefault(); drop.classList.remove("drag-over"); choose(event.dataTransfer.files[0]); };
  const select = element("select", { name: "role" }, ...[...roles].map(([value, label]) => option(label, value)));
  select.value = "primary_textbook";
  dialog({ title: "上传课程教材", submit: "上传并建立索引", contents: [input, drop, field("材料名称", title), field("材料类型", select), progress, status],
    action: async (data) => {
      if (!file || !/\.pdf$/i.test(file.name) || !file.size) throw new Error("请选择有效的 PDF 文件。");
      if (file.size > limit * MiB) throw new Error(`PDF 大小超过 ${limit} MiB。`);
      status.hidden = progress.hidden = false;
      progress.value = 0;
      status.textContent = "正在上传 PDF…";
      try {
        const result = await uploadPDF(course, file, data.get("title"), data.get("role"), (fraction) => {
          if (fraction === null || fraction === 1) progress.removeAttribute("value");
          else progress.value = fraction;
          if (fraction === 1) status.textContent = "正在提取文字并建立索引…";
        });
        state.role = "";
        state.materialQuery = "";
        if ($("material-search")) $("material-search").value = "";
        toast(result.created ? "教材已建立索引。" : "当前课程已有这份同类型教材。");
      } finally {
        status.hidden = progress.hidden = true;
        refreshMaterials(course).catch((error) => toast(error.message, true));
      }
    },
  });
}

function renderSettings() {
  const course = state.course.course;
  const sessions = state.course.sessions;
  const context = course.course_context;
  const form = $("course-form");
  form.elements.name.value = course.course_name;
  form.elements.teacher.value = context.teacher_instructions || "";
  form.elements.syllabus.value = context.syllabus || "";
  form.onsubmit = async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    const errorField = $("course-error");
    errorField.hidden = true;
    submit.disabled = true;
    try {
      await request(endpoint("courses", course.course_id), { method: "PUT", body: Object.fromEntries(new FormData(form)) });
      if (course.course_id === state.courseId) await refreshWorkspace(course.course_id, state.sessionId);
      toast("课程设置已保存。");
    } catch (error) { errorField.hidden = false; errorField.textContent = error.message; }
    finally { submit.disabled = false; }
  };
  $("capabilities").replaceChildren(...skills.map((skill) => {
    const available = state.workspace.skills[skill.id];
    return element("li", {}, skill.label, element("small", { class: available ? null : "missing" }, available ? "可用" : "文件待检查"));
  }));
  $("delete-course").onclick = () => confirmAction("删除本课程", `将从新版中删除「${course.course_name}」的教材和会话。`, "删除课程", async () => {
    await request(endpoint("courses", course.course_id), { method: "DELETE" });
    for (const session of sessions) clearDraft(session.session_id);
    goStudy();
    await refreshWorkspace(null, null);
    toast("课程已删除。");
  });
}

fillIcons(document);
state.page = readPage();
$("open-menu").onclick = () => setMenu(true);
$("close-menu").onclick = $("nav-scrim").onclick = () => { setMenu(false); $("open-menu").focus(); };
$("new-course").onclick = newCourseDialog;
$("new-session").onclick = newSessionDialog;
$("connect").onclick = $("top-model").onclick = connectionDialog;
$("course-select").onchange = (event) => safelyOpen(event.target.value, null);
$("close-dialog").onclick = $("cancel-dialog").onclick = () => $("dialog").close();
$("dialog").addEventListener("cancel", (event) => { if (dialogBusy) event.preventDefault(); });
$("dialog").addEventListener("close", () => { $("dialog-body").replaceChildren(); submitDialog = null; });
$("dialog-form").onsubmit = async (event) => {
  event.preventDefault();
  if (dialogBusy || !submitDialog) return;
  const form = new FormData(event.currentTarget);
  dialogBusy = true;
  $("dialog-error").hidden = true;
  const controls = [$("close-dialog"), $("cancel-dialog"), $("submit-dialog")];
  controls.forEach((control) => { control.disabled = true; });
  try {
    await submitDialog(form);
    $("dialog").close();
  } catch (error) {
    $("dialog-error").textContent = error.message;
    $("dialog-error").hidden = false;
  } finally {
    dialogBusy = false;
    controls.forEach((control) => { control.disabled = false; });
  }
};
window.addEventListener("hashchange", () => {
  if (location.hash === "#main") return;
  state.page = readPage();
  setMenu(false);
  if ($("main").getAttribute("aria-busy") !== "true") render();
  window.scrollTo({ top: 0 });
});
window.addEventListener("resize", () => {
  const plot = $("welcome-plot");
  if (plot) drawPlot(plot);
  if (window.innerWidth > 700 && $("sidebar").classList.contains("open")) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("dialog").open && $("sidebar").classList.contains("open")) setMenu(false);
});

function start() {
  refreshWorkspace(stored("course"), null).catch((error) => loadError(error, start));
}

start();
