const STORAGE_KEY = "language-skill-scoreboard-v1";
const MAX_CASE_IMAGES = 4;
const MAX_SOURCE_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_READY_IMAGE_BYTES = 3_500_000;
const MAX_IMAGE_EDGE = 2200;
const ACCEPTED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const caseImages = new Map();

const dimensions = [
  { id: "clarity", name: "通俗易懂", hint: "数学含义是否容易抓住" },
  { id: "natural", name: "语言自然", hint: "是否符合自然的中文表达" },
  { id: "rigor", name: "数学严谨", hint: "条件、逻辑和术语是否准确" },
  { id: "flow", name: "阅读流畅", hint: "是否容易连续读下去" },
  { id: "structure", name: "结构清楚", hint: "重点、步骤和公式是否易找" },
];

function uid(prefix = "id") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function createLatestCandidate() {
  return {
    id: uid("skill"),
    name: "Language Refinement · 口语短段版",
    skill: latestLanguageRefinementSkill,
  };
}

function sampleState() {
  const candidates = [
    {
      id: "skill-a",
      name: "SKILL A · 通俗教材型",
      skill: "You are a mathematical language editor. Preserve the mathematics and write natural, clear Chinese in a readable textbook style. Make logical connections explicit and keep explanations focused.",
    },
    {
      id: "skill-b",
      name: "SKILL B · 自然讲解型",
      skill: "You refine mathematical content for learners. Preserve every mathematical condition and explain the ideas in familiar, direct Chinese. Use short-to-medium sentences and helpful transitions.",
    },
    {
      id: "skill-c",
      name: "SKILL C · 精炼严谨型",
      skill: "You edit mathematical writing into concise, rigorous Chinese. Preserve definitions, quantifiers, formulas, and proof structure. Use precise terminology and compact paragraphs.",
    },
    createLatestCandidate(),
  ];
  return {
    version: 1,
    experiment: {
      title: "Language Refinement · 第一轮",
      round: "Round 01",
      description: "在同一份材料上比较不同的 Language Refinement SKILL。",
    },
    candidates,
    generation: {
      model: "ecnu-max",
      runs: 2,
      concurrency: 1,
      temperature: 0.7,
      mode: "replace",
    },
    cases: [
      {
        id: "case-demo",
        title: "示例：数学定义的语言优化",
        prompt: "请将下面的数学定义改写为准确、自然、通俗易懂的中文。",
        responses: [
          {
            id: "response-a",
            candidateId: "skill-a",
            text: "设 G 是一个集合。如果 G 上定义了一种二元运算，并且这种运算满足结合律，G 中存在单位元，而且每个元素都有逆元，那么称 G 为一个群（group）。",
            scores: {},
            overall: null,
            mathIssue: false,
            note: "",
          },
          {
            id: "response-b",
            candidateId: "skill-b",
            text: "群（group）可以理解为一个带有运算的集合。这个运算需要满足三点：运算具有结合性；集合中有一个不改变其他元素的单位元；每个元素都能找到相应的逆元。满足这些条件的集合 G 就称为群。",
            scores: {},
            overall: null,
            mathIssue: false,
            note: "",
          },
          {
            id: "response-c",
            candidateId: "skill-c",
            text: "设 G 为非空集合，\u00b7 为 G 上的二元运算。若 \u00b7 满足结合律，且 G 含有单位元，同时每个元素均存在逆元，则称 (G, \u00b7) 为群（group）。",
            scores: {},
            overall: null,
            mathIssue: false,
            note: "",
          },
        ],
      },
    ],
    reviewOrder: [],
    currentReview: 0,
  };
}

function loadState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!parsed || !parsed.candidates || !parsed.cases) return sampleState();
    parsed.generation ||= {
      model: "ecnu-max",
      runs: 2,
      concurrency: 1,
      temperature: 0.7,
      mode: "replace",
    };
    parsed.generation.temperature = Math.max(
      0,
      Math.min(1, Number(parsed.generation.temperature ?? 0.7)),
    );
    parsed.candidates = parsed.candidates.map((candidate) => ({
      ...candidate,
      skill: candidate.skill || "",
    }));
    return parsed;
  } catch {
    return sampleState();
  }
}

let state = loadState();
let activeView = "setup";
let toastTimer;
let serverApiReady = false;
let ecnuApiKey = "";
let tokenValidated = false;
let generationRunning = false;

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showToast(message) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2200);
}

function imagesForCase(caseId) {
  return caseImages.get(caseId) || [];
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("图片读取失败，请重新选择。"));
    reader.readAsDataURL(file);
  });
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片处理失败，请重新选择。"))),
      "image/jpeg",
      quality,
    );
  });
}

async function prepareImage(file) {
  if (!ACCEPTED_IMAGE_TYPES.has(file.type)) {
    throw new Error(`${file.name}：请选择 JPG、PNG 或 WebP 图片。`);
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error(`${file.name}：原图请控制在 12 MB 以内。`);
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name}：浏览器无法读取这张图片。`);
  }

  const width = bitmap.width;
  const height = bitmap.height;
  let preparedFile = file;
  if (file.size > MAX_READY_IMAGE_BYTES || Math.max(width, height) > MAX_IMAGE_EDGE) {
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.92, 0.84, 0.76]) {
      preparedFile = await canvasToBlob(canvas, quality);
      if (preparedFile.size <= MAX_READY_IMAGE_BYTES) break;
    }
  }
  bitmap.close();

  return {
    id: uid("image"),
    name: file.name,
    type: preparedFile.type || file.type,
    size: preparedFile.size,
    width,
    height,
    dataUrl: await readFileAsDataUrl(preparedFile),
  };
}

async function handleImageFiles(caseId, files) {
  const current = imagesForCase(caseId);
  const remaining = MAX_CASE_IMAGES - current.length;
  if (remaining <= 0) {
    showToast(`每道测试题最多上传 ${MAX_CASE_IMAGES} 张图片`);
    return;
  }

  const selected = Array.from(files).slice(0, remaining);
  if (!selected.length) return;
  showToast("正在处理图片");
  const prepared = [];
  const errors = [];
  for (const file of selected) {
    try {
      prepared.push(await prepareImage(file));
    } catch (error) {
      errors.push(error.message);
    }
  }

  if (prepared.length) caseImages.set(caseId, [...current, ...prepared]);
  renderSetup();
  if (errors.length) showToast(errors[0]);
  else showToast(`已添加 ${prepared.length} 张图片`);
}

function allResponses() {
  return state.cases.flatMap((testCase) =>
    testCase.responses.map((response) => ({ ...response, caseId: testCase.id })),
  );
}

function reviewed(response) {
  return Number.isFinite(response.overall);
}

function ensureReviewOrder(force = false) {
  const ids = allResponses().filter((item) => item.text.trim()).map((item) => item.id);
  const sameIds =
    state.reviewOrder.length === ids.length &&
    state.reviewOrder.every((id) => ids.includes(id));
  if (sameIds && !force) return;
  state.reviewOrder = [...ids]
    .map((id) => ({ id, sort: Math.random() }))
    .sort((a, b) => a.sort - b.sort)
    .map((item) => item.id);
  state.currentReview = 0;
  saveState();
}

function setView(view) {
  activeView = view;
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.view === view);
  });
  document.querySelectorAll(".view").forEach((section) => {
    section.classList.toggle("is-visible", section.id === `view-${view}`);
  });
  if (view === "setup") renderSetup();
  if (view === "review") {
    ensureReviewOrder();
    renderReview();
  }
  if (view === "results") renderResults();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function setupHeader() {
  const responses = allResponses().filter((item) => item.text.trim());
  const done = responses.filter(reviewed).length;
  return `
    <div class="page-heading">
      <div>
        <p class="eyebrow">Generate & compare</p>
        <h1 class="page-title">批量生成，再公平比较</h1>
        <p class="page-subtitle">为每个候选 SKILL 粘贴完整指令，通过文字或照片添加测试题。网站调用华东师大多模态 API 批量生成，并自动建立匿名评分队列。</p>
      </div>
      <div class="hero-stats">
        <div class="stat-pill"><strong>${state.candidates.length}</strong>候选 SKILL</div>
        <div class="stat-pill"><strong>${state.cases.length}</strong>测试题</div>
        <div class="stat-pill"><strong>${done}/${responses.length}</strong>已评分</div>
      </div>
    </div>`;
}

function renderSetup() {
  const container = document.querySelector("#view-setup");
  container.innerHTML = `
    ${setupHeader()}
    <article class="card generation-card">
      <div class="card-head">
        <div>
          <h2>华东师大 API 批量生成</h2>
        </div>
        <span class="status-badge" id="api-status">等待输入令牌</span>
      </div>
      <div class="card-body">
        <div class="credential-row">
          <div class="field">
            <label for="api-key-input">华东师大 API 令牌</label>
            <div class="secret-input-wrap">
              <input id="api-key-input" type="password" autocomplete="off" placeholder="仅保留在当前网页标签中" value="${escapeHtml(ecnuApiKey)}" />
              <button class="button ghost small" id="toggle-api-key" type="button">显示</button>
            </div>
          </div>
          <button class="button secondary" id="verify-api-key" type="button">测试连接</button>
        </div>
        <div class="generation-layout">
          <div class="generation-fields">
            <div class="field">
              <label for="generation-model">模型</label>
              <select id="generation-model">
                <option value="ecnu-max" ${state.generation.model === "ecnu-max" ? "selected" : ""}>ecnu-max · 高质量</option>
                <option value="ecnu-plus" ${state.generation.model === "ecnu-plus" ? "selected" : ""}>ecnu-plus · 快速经济</option>
              </select>
            </div>
            <div class="field">
              <label for="generation-runs">每组输出次数</label>
              <select id="generation-runs">
                ${[1, 2, 3, 4, 5].map((value) => `<option value="${value}" ${state.generation.runs === value ? "selected" : ""}>${value} 次</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="generation-concurrency">同时请求</label>
              <select id="generation-concurrency">
                ${[1, 2, 3].map((value) => `<option value="${value}" ${state.generation.concurrency === value ? "selected" : ""}>${value} 个</option>`).join("")}
              </select>
            </div>
            <div class="field">
              <label for="generation-temperature">变化程度 <span id="temperature-value">${state.generation.temperature.toFixed(1)}</span></label>
              <input id="generation-temperature" type="range" min="0" max="1" step="0.1" value="${Math.min(1, state.generation.temperature)}" />
            </div>
            <div class="field">
              <label for="generation-mode">回答处理</label>
              <select id="generation-mode">
                <option value="replace" ${state.generation.mode === "replace" ? "selected" : ""}>替换当前回答</option>
                <option value="append" ${state.generation.mode === "append" ? "selected" : ""}>追加新回答</option>
              </select>
            </div>
          </div>
          <button class="button" id="generate-all" disabled>生成并开始匿名评分</button>
        </div>
        <p class="generation-note"><strong id="generation-estimate"></strong> 令牌和上传图片只保留在当前页面内存中，刷新或关闭页面后自动清除。生成时，令牌、测试题、图片和候选 SKILL 会经本站服务端发送至华东师大 ChatECNU，并消耗相应 credits。</p>
        <div class="generation-progress" id="generation-progress">
          <div class="generation-progress-head"><strong id="generation-progress-label">正在生成</strong><span id="generation-progress-count">0/0</span></div>
          <div class="progress-line"><span id="generation-progress-bar" style="width:0%"></span></div>
          <div class="generation-errors" id="generation-errors"></div>
        </div>
      </div>
    </article>
    <div class="grid-2">
      <article class="card">
        <div class="card-head"><h2>实验信息</h2><span class="blind-code">自动保存</span></div>
        <div class="card-body">
          <div class="field">
            <label for="experiment-title">实验名称</label>
            <input id="experiment-title" value="${escapeHtml(state.experiment.title)}" />
          </div>
          <div class="field">
            <label for="experiment-round">轮次</label>
            <input id="experiment-round" value="${escapeHtml(state.experiment.round)}" />
          </div>
          <div class="field">
            <label for="experiment-description">说明</label>
            <textarea id="experiment-description">${escapeHtml(state.experiment.description)}</textarea>
          </div>
          <div class="inline-actions">
            <button class="button ghost small" id="reset-sample">恢复示例</button>
            <button class="button danger small" id="new-experiment">新建空白实验</button>
          </div>
        </div>
      </article>
      <article class="card">
        <div class="card-head">
          <h2>候选 SKILL</h2>
          <div class="inline-actions">
            <button class="button secondary small" id="load-latest-skill" type="button">加入最新版</button>
            <button class="button ghost small" id="add-candidate" type="button">＋ 添加候选</button>
          </div>
        </div>
        <div class="card-body stack" id="candidate-list">
          ${state.candidates
            .map(
              (candidate, index) => `
              <div class="candidate-card" data-candidate-id="${candidate.id}">
                <div class="candidate-row">
                  <span class="candidate-badge">${String.fromCharCode(65 + index)}</span>
                  <input aria-label="候选名称" value="${escapeHtml(candidate.name)}" />
                  <button class="remove-button" data-remove-candidate="${candidate.id}" title="移除候选">×</button>
                </div>
                <div class="candidate-skill-wrap">
                  <label><span>完整 SKILL 指令</span><span>${candidate.skill.length.toLocaleString()} 字符</span></label>
                  <textarea class="candidate-skill" aria-label="${escapeHtml(candidate.name)} 的完整 SKILL" placeholder="在这里粘贴该候选版本的完整 SKILL.md……">${escapeHtml(candidate.skill)}</textarea>
                </div>
              </div>`,
            )
            .join("")}
        </div>
      </article>
    </div>

    <div class="section-spacer page-heading">
      <div>
        <p class="eyebrow">Test cases & outputs</p>
        <h2 class="page-title" style="font-size:32px">测试题与回答</h2>
      </div>
      <button class="button" id="add-case">＋ 添加测试题</button>
    </div>
    <div id="case-list">
      ${state.cases.map((testCase, index) => renderCaseEditor(testCase, index)).join("")}
    </div>
    <div class="section-spacer inline-actions" style="justify-content:flex-end">
      <button class="button secondary" id="shuffle-order">重新生成匿名顺序</button>
      <button class="button" id="start-review">开始匿名评分 →</button>
    </div>
  `;
  bindSetupEvents();
}

function renderCaseEditor(testCase, index) {
  return `
    <article class="card case-card" data-case-id="${testCase.id}">
      <div class="card-head">
        <div class="case-title-wrap">
          <span class="case-number">${String(index + 1).padStart(2, "0")}</span>
          <input class="case-title-input" aria-label="测试题名称" value="${escapeHtml(testCase.title)}" />
        </div>
        <button class="button danger small" data-remove-case="${testCase.id}">移除测试题</button>
      </div>
      <div class="card-body">
        <div class="field">
          <label>原始材料或任务要求</label>
          <textarea class="case-prompt" placeholder="输入问题或任务要求；也可以只上传题目照片。">${escapeHtml(testCase.prompt)}</textarea>
        </div>
        ${renderImageUploader(testCase)}
        <div class="response-grid">
          ${state.candidates
            .map((candidate, candidateIndex) => {
              const responses = testCase.responses.filter((item) => item.candidateId === candidate.id);
              return `
                <div class="response-column">
                  <h4>${String.fromCharCode(65 + candidateIndex)} · ${escapeHtml(candidate.name)}</h4>
                  <div class="response-list">
                    ${responses.map((response, responseIndex) => responseEditor(response, responseIndex)).join("")}
                  </div>
                  <button class="button ghost small add-response" data-case-id="${testCase.id}" data-candidate-id="${candidate.id}">＋ 添加一次输出</button>
                </div>`;
            })
            .join("")}
        </div>
      </div>
    </article>`;
}

function renderImageUploader(testCase) {
  const images = imagesForCase(testCase.id);
  return `
    <div class="image-uploader" data-image-drop-zone="${testCase.id}">
      <div class="image-uploader-head">
        <div>
          <strong>题目图片</strong>
          <span>JPG、PNG、WebP · 最多 ${MAX_CASE_IMAGES} 张 · 大图会自动优化</span>
        </div>
        <label class="button secondary small image-pick-button">
          ＋ 上传图片
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple data-image-input="${testCase.id}" />
        </label>
      </div>
      ${
        images.length
          ? `<div class="image-preview-grid">${images
              .map(
                (image) => `
                <figure class="image-preview-card">
                  <img src="${escapeHtml(image.dataUrl)}" alt="${escapeHtml(image.name)}" />
                  <figcaption>
                    <span title="${escapeHtml(image.name)}">${escapeHtml(image.name)}</span>
                    <small>${image.width} × ${image.height}</small>
                  </figcaption>
                  <button type="button" class="remove-button" data-remove-image="${image.id}" title="移除图片">×</button>
                </figure>`,
              )
              .join("")}</div>`
          : `<div class="image-empty">把照片拖到这里，或点击“上传图片”</div>`
      }
    </div>`;
}

function responseEditor(response, index) {
  return `
    <div class="response-item" data-response-id="${response.id}">
      <textarea aria-label="第 ${index + 1} 次输出" placeholder="粘贴该 SKILL 的一次完整输出……">${escapeHtml(response.text)}</textarea>
      <button class="remove-button" data-remove-response="${response.id}" title="移除此输出">×</button>
    </div>`;
}

function bindSetupEvents() {
  const syncExperiment = () => {
    state.experiment.title = document.querySelector("#experiment-title").value;
    state.experiment.round = document.querySelector("#experiment-round").value;
    state.experiment.description = document.querySelector("#experiment-description").value;
    saveState();
  };
  ["experiment-title", "experiment-round", "experiment-description"].forEach((id) => {
    document.querySelector(`#${id}`).addEventListener("input", syncExperiment);
  });

  document.querySelectorAll(".candidate-row input").forEach((input) => {
    input.addEventListener("input", (event) => {
      const id = event.target.closest(".candidate-card").dataset.candidateId;
      state.candidates.find((item) => item.id === id).name = event.target.value;
      saveState();
    });
  });

  document.querySelectorAll(".candidate-skill").forEach((textarea) => {
    textarea.addEventListener("input", (event) => {
      const id = event.target.closest(".candidate-card").dataset.candidateId;
      state.candidates.find((item) => item.id === id).skill = event.target.value;
      saveState();
      updateGenerationEstimate();
    });
  });

  const generationInputs = {
    model: document.querySelector("#generation-model"),
    runs: document.querySelector("#generation-runs"),
    concurrency: document.querySelector("#generation-concurrency"),
    temperature: document.querySelector("#generation-temperature"),
    mode: document.querySelector("#generation-mode"),
  };
  generationInputs.model.addEventListener("change", (event) => {
    state.generation.model = event.target.value;
    saveState();
  });
  generationInputs.runs.addEventListener("change", (event) => {
    state.generation.runs = Number(event.target.value);
    saveState();
    updateGenerationEstimate();
  });
  generationInputs.concurrency.addEventListener("change", (event) => {
    state.generation.concurrency = Number(event.target.value);
    saveState();
  });
  generationInputs.temperature.addEventListener("input", (event) => {
    state.generation.temperature = Number(event.target.value);
    document.querySelector("#temperature-value").textContent = state.generation.temperature.toFixed(1);
    saveState();
  });
  generationInputs.mode.addEventListener("change", (event) => {
    state.generation.mode = event.target.value;
    saveState();
  });
  const apiKeyInput = document.querySelector("#api-key-input");
  apiKeyInput.addEventListener("input", (event) => {
    ecnuApiKey = event.target.value.trim();
    tokenValidated = false;
    updateApiStatusBadge();
    updateGenerationEstimate();
  });
  document.querySelector("#toggle-api-key").addEventListener("click", (event) => {
    const visible = apiKeyInput.type === "text";
    apiKeyInput.type = visible ? "password" : "text";
    event.target.textContent = visible ? "显示" : "隐藏";
  });
  document.querySelector("#verify-api-key").addEventListener("click", verifyApiKey);
  document.querySelector("#generate-all").addEventListener("click", generateAllResponses);

  document.querySelectorAll(".case-card").forEach((card) => {
    const testCase = state.cases.find((item) => item.id === card.dataset.caseId);
    card.querySelector(".case-title-input").addEventListener("input", (event) => {
      testCase.title = event.target.value;
      saveState();
    });
    card.querySelector(".case-prompt").addEventListener("input", (event) => {
      testCase.prompt = event.target.value;
      saveState();
      updateGenerationEstimate();
    });
    const imageInput = card.querySelector("[data-image-input]");
    imageInput.addEventListener("change", (event) => {
      handleImageFiles(testCase.id, event.target.files);
    });
    const dropZone = card.querySelector("[data-image-drop-zone]");
    dropZone.addEventListener("dragover", (event) => {
      event.preventDefault();
      dropZone.classList.add("is-dragging");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("is-dragging"));
    dropZone.addEventListener("drop", (event) => {
      event.preventDefault();
      dropZone.classList.remove("is-dragging");
      handleImageFiles(testCase.id, event.dataTransfer.files);
    });
    card.querySelectorAll("[data-remove-image]").forEach((button) => {
      button.addEventListener("click", () => {
        const remaining = imagesForCase(testCase.id).filter(
          (image) => image.id !== button.dataset.removeImage,
        );
        if (remaining.length) caseImages.set(testCase.id, remaining);
        else caseImages.delete(testCase.id);
        renderSetup();
        showToast("图片已移除");
      });
    });
    card.querySelectorAll(".response-item textarea").forEach((textarea) => {
      textarea.addEventListener("input", (event) => {
        const id = event.target.closest(".response-item").dataset.responseId;
        const response = testCase.responses.find((item) => item.id === id);
        response.text = event.target.value;
        saveState();
      });
    });
  });

  function addCandidate(candidate) {
    state.candidates.push(candidate);
    state.cases.forEach((testCase) => {
      testCase.responses.push(blankResponse(candidate.id));
    });
    saveState();
    renderSetup();
  }

  document.querySelector("#add-candidate").addEventListener("click", () => {
    addCandidate({
      id: uid("skill"),
      name: `SKILL ${String.fromCharCode(65 + state.candidates.length)}`,
      skill: "",
    });
  });

  document.querySelector("#load-latest-skill").addEventListener("click", () => {
    if (state.candidates.some((candidate) => candidate.skill.trim() === latestLanguageRefinementSkill)) {
      showToast("最新版已在当前实验中");
      return;
    }
    addCandidate(createLatestCandidate());
    showToast("已加入口语短段版");
  });

  document.querySelectorAll("[data-remove-candidate]").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.candidates.length <= 2) {
        showToast("至少保留两个候选 SKILL");
        return;
      }
      const id = button.dataset.removeCandidate;
      state.candidates = state.candidates.filter((item) => item.id !== id);
      state.cases.forEach((testCase) => {
        testCase.responses = testCase.responses.filter((item) => item.candidateId !== id);
      });
      saveState();
      renderSetup();
    });
  });

  document.querySelector("#add-case").addEventListener("click", () => {
    state.cases.push({
      id: uid("case"),
      title: `测试题 ${state.cases.length + 1}`,
      prompt: "",
      responses: state.candidates.map((candidate) => blankResponse(candidate.id)),
    });
    saveState();
    renderSetup();
  });

  document.querySelectorAll("[data-remove-case]").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.cases.length <= 1) {
        showToast("至少保留一道测试题");
        return;
      }
      caseImages.delete(button.dataset.removeCase);
      state.cases = state.cases.filter((item) => item.id !== button.dataset.removeCase);
      saveState();
      renderSetup();
    });
  });

  document.querySelectorAll(".add-response").forEach((button) => {
    button.addEventListener("click", () => {
      const testCase = state.cases.find((item) => item.id === button.dataset.caseId);
      testCase.responses.push(blankResponse(button.dataset.candidateId));
      saveState();
      renderSetup();
    });
  });

  document.querySelectorAll("[data-remove-response]").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest(".case-card");
      const testCase = state.cases.find((item) => item.id === card.dataset.caseId);
      testCase.responses = testCase.responses.filter((item) => item.id !== button.dataset.removeResponse);
      saveState();
      renderSetup();
    });
  });

  document.querySelector("#shuffle-order").addEventListener("click", () => {
    ensureReviewOrder(true);
    showToast("匿名顺序已重新生成");
  });
  document.querySelector("#start-review").addEventListener("click", () => setView("review"));
  document.querySelector("#reset-sample").addEventListener("click", () => {
    if (!confirm("恢复示例会替换当前浏览器中的实验数据。继续吗？")) return;
    caseImages.clear();
    state = sampleState();
    saveState();
    renderSetup();
  });
  document.querySelector("#new-experiment").addEventListener("click", () => {
    if (!confirm("新建空白实验会替换当前浏览器中的实验数据。建议先导出备份。继续吗？")) return;
    caseImages.clear();
    state = emptyState();
    saveState();
    renderSetup();
  });

  updateGenerationEstimate();
  checkApiStatus();
}

function generationPlan() {
  const candidates = state.candidates.filter((candidate) => candidate.skill.trim());
  const cases = state.cases.filter(
    (testCase) => testCase.prompt.trim() || imagesForCase(testCase.id).length,
  );
  const jobs = [];
  cases.forEach((testCase) => {
    candidates.forEach((candidate) => {
      for (let run = 1; run <= state.generation.runs; run += 1) {
        jobs.push({ testCase, candidate, run });
      }
    });
  });
  return { candidates, cases, jobs };
}

function updateGenerationEstimate() {
  const estimate = document.querySelector("#generation-estimate");
  const button = document.querySelector("#generate-all");
  if (!estimate || !button) return;
  const { candidates, cases, jobs } = generationPlan();
  const imageCount = cases.reduce(
    (total, testCase) => total + imagesForCase(testCase.id).length,
    0,
  );
  const imageSummary = imageCount ? `，包含 ${imageCount} 张图片` : "";
  estimate.textContent = `本次预计调用 ${jobs.length} 次（${cases.length} 道题 × ${candidates.length} 个 SKILL × ${state.generation.runs} 次${imageSummary}）。`;
  button.disabled = !(serverApiReady || ecnuApiKey) || generationRunning || jobs.length === 0;
}

async function checkApiStatus() {
  try {
    const response = await fetch("/api/status", { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error();
    const status = await response.json();
    serverApiReady = Boolean(status.configured);
    if (!state.generation.model && status.defaultModel) state.generation.model = status.defaultModel;
  } catch {
    serverApiReady = false;
  }
  updateApiStatusBadge();
  updateGenerationEstimate();
}

function updateApiStatusBadge() {
  const badge = document.querySelector("#api-status");
  if (!badge) return;
  if (tokenValidated) {
    badge.textContent = "令牌验证成功";
    badge.classList.add("is-ready");
  } else if (ecnuApiKey) {
    badge.textContent = "已输入令牌，可直接生成";
    badge.classList.add("is-ready");
  } else if (serverApiReady) {
    badge.textContent = "已连接服务端令牌";
    badge.classList.add("is-ready");
  } else {
    badge.textContent = "等待输入令牌";
    badge.classList.remove("is-ready");
  }
}

async function verifyApiKey() {
  if (!ecnuApiKey && !serverApiReady) {
    showToast("请先输入华东师大 API 令牌");
    return;
  }
  const button = document.querySelector("#verify-api-key");
  button.disabled = true;
  button.textContent = "正在验证";
  try {
    const response = await fetch("/api/verify-token", {
      method: "POST",
      headers: ecnuApiKey ? { "x-ecnu-api-key": ecnuApiKey } : {},
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.valid) throw new Error(payload.error || "连接验证失败");
    tokenValidated = true;
    updateApiStatusBadge();
    showToast("华东师大 API 连接成功");
  } catch (error) {
    tokenValidated = false;
    updateApiStatusBadge();
    showToast(error.message);
  } finally {
    button.disabled = false;
    button.textContent = "测试连接";
  }
}

async function generateAllResponses() {
  if (generationRunning) return;
  const { jobs } = generationPlan();
  if (!serverApiReady && !ecnuApiKey) {
    showToast("请先输入华东师大 API 令牌");
    return;
  }
  if (!jobs.length) {
    showToast("请先填写候选 SKILL，并输入测试题文字或上传图片");
    return;
  }
  if (jobs.length > 30 && !confirm(`本次将调用华东师大 API ${jobs.length} 次并消耗 credits。继续生成吗？`)) {
    return;
  }

  generationRunning = true;
  updateGenerationEstimate();
  const progress = document.querySelector("#generation-progress");
  progress.classList.add("is-visible");
  const errors = [];
  const generatedResponses = [];
  let completed = 0;
  let cursor = 0;

  const updateProgress = () => {
    const count = document.querySelector("#generation-progress-count");
    const bar = document.querySelector("#generation-progress-bar");
    const label = document.querySelector("#generation-progress-label");
    const errorBox = document.querySelector("#generation-errors");
    if (!count || !bar || !label || !errorBox) return;
    count.textContent = `${completed}/${jobs.length}`;
    bar.style.width = `${Math.round((completed / jobs.length) * 100)}%`;
    label.textContent = completed === jobs.length ? "本批次生成完成" : "正在排队生成回答";
    errorBox.textContent = errors.length ? `已有 ${errors.length} 次失败：${errors.slice(-2).join("；")}` : "";
  };
  updateProgress();

  const worker = async () => {
    while (cursor < jobs.length) {
      const jobIndex = cursor;
      cursor += 1;
      const job = jobs[jobIndex];
      try {
        const result = await requestGeneratedAnswer(job);
        generatedResponses.push({
          testCaseId: job.testCase.id,
          response: {
            ...blankResponse(job.candidate.id),
            text: result.text,
            model: result.model,
            usage: result.usage,
            responseId: result.responseId,
            generatedAt: new Date().toISOString(),
          },
        });
      } catch (error) {
        errors.push(`${job.testCase.title} / ${job.candidate.name}：${error.message}`);
      } finally {
        completed += 1;
        updateProgress();
      }
    }
  };

  const concurrency = Math.max(1, Math.min(3, state.generation.concurrency));
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  generationRunning = false;
  if (!generatedResponses.length) {
    updateGenerationEstimate();
    showToast(errors[0] || "本批次没有生成成功的回答");
    return;
  }

  if (state.generation.mode === "replace") {
    const candidateIds = new Set(jobs.map((job) => job.candidate.id));
    const caseIds = new Set(jobs.map((job) => job.testCase.id));
    state.cases.forEach((testCase) => {
      if (caseIds.has(testCase.id)) {
        testCase.responses = testCase.responses.filter(
          (response) => !candidateIds.has(response.candidateId),
        );
      }
    });
  }

  generatedResponses.forEach(({ testCaseId, response }) => {
    state.cases.find((item) => item.id === testCaseId).responses.push(response);
  });
  state.reviewOrder = generatedResponses
    .map(({ response }) => ({ id: response.id, sort: Math.random() }))
    .sort((a, b) => a.sort - b.sort)
    .map((item) => item.id);
  state.currentReview = 0;
  saveState();
  showToast(
    errors.length
      ? `已生成 ${generatedResponses.length} 份回答，${errors.length} 次失败`
      : `已生成 ${generatedResponses.length} 份回答，正在进入匿名评分`,
  );
  setView("review");
}

async function requestGeneratedAnswer(job, retry = true) {
  const headers = { "content-type": "application/json", accept: "application/json" };
  if (ecnuApiKey) headers["x-ecnu-api-key"] = ecnuApiKey;
  const response = await fetch("/api/generate-one", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: state.generation.model,
      instructions: job.candidate.skill,
      prompt: job.testCase.prompt,
      images: imagesForCase(job.testCase.id).map((image) => ({ dataUrl: image.dataUrl })),
      temperature: state.generation.temperature,
    }),
  });
  if (response.status === 429 && retry) {
    await new Promise((resolve) => setTimeout(resolve, 1400));
    return requestGeneratedAnswer(job, false);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  return payload;
}

function blankResponse(candidateId) {
  return {
    id: uid("response"),
    candidateId,
    text: "",
    scores: {},
    overall: null,
    mathIssue: false,
    note: "",
  };
}

function emptyState() {
  const candidates = [
    createLatestCandidate(),
    { id: uid("skill"), name: "SKILL B", skill: "" },
    { id: uid("skill"), name: "SKILL C", skill: "" },
  ];
  return {
    version: 1,
    experiment: { title: "Language Refinement · 新实验", round: "Round 01", description: "" },
    candidates,
    generation: {
      model: "ecnu-max",
      runs: 2,
      concurrency: 1,
      temperature: 0.7,
      mode: "replace",
    },
    cases: [
      {
        id: uid("case"),
        title: "测试题 1",
        prompt: "",
        responses: candidates.map((candidate) => blankResponse(candidate.id)),
      },
    ],
    reviewOrder: [],
    currentReview: 0,
  };
}

function responseContext(responseId) {
  for (const testCase of state.cases) {
    const response = testCase.responses.find((item) => item.id === responseId);
    if (response) return { testCase, response };
  }
  return null;
}

function blindLabel(index) {
  return `匿名回答 ${String(index + 1).padStart(2, "0")}`;
}

function renderReviewImages(caseId) {
  const images = imagesForCase(caseId);
  if (!images.length) return "";
  return `<div class="review-prompt-images">${images
    .map(
      (image) =>
        `<img src="${escapeHtml(image.dataUrl)}" alt="${escapeHtml(image.name)}" />`,
    )
    .join("")}</div>`;
}

const mathDelimiters = [
  { left: "$$", right: "$$", display: true },
  { left: "\\[", right: "\\]", display: true },
  { left: "\\(", right: "\\)", display: false },
  { left: "$", right: "$", display: false },
  ...[
    "equation", "equation*", "align", "align*", "alignat", "alignat*",
    "gather", "gather*", "aligned", "cases", "matrix", "pmatrix", "bmatrix",
  ].map((name) => ({
    left: "\\begin{" + name + "}",
    right: "\\end{" + name + "}",
    display: true,
  })),
];

function renderReviewMath(container) {
  for (const content of container.querySelectorAll(".math-content")) {
    window.renderMathInElement?.(content, {
      delimiters: mathDelimiters,
      trust: false,
      throwOnError: true,
      errorCallback: () => {},
      maxExpand: 500,
      maxSize: 30,
    });
  }
}

function renderReview() {
  const container = document.querySelector("#view-review");
  if (!state.reviewOrder.length) {
    container.innerHTML = `
      <div class="empty-state card">
        <strong>还没有可以评分的回答</strong>
        先在实验配置中粘贴至少一份完整回答。
        <div style="margin-top:18px"><button class="button" id="back-to-setup">返回配置</button></div>
      </div>`;
    document.querySelector("#back-to-setup").addEventListener("click", () => setView("setup"));
    return;
  }

  state.currentReview = Math.max(0, Math.min(state.currentReview, state.reviewOrder.length - 1));
  const responseId = state.reviewOrder[state.currentReview];
  const { testCase, response } = responseContext(responseId);
  const completed = allResponses().filter(reviewed).length;
  const progress = Math.round((completed / state.reviewOrder.length) * 100);

  container.innerHTML = `
    <div class="page-heading">
      <div>
        <p class="eyebrow">Blind review · ${escapeHtml(state.experiment.round)}</p>
        <h1 class="page-title">只评价眼前的文字</h1>
        <p class="page-subtitle">候选来源将在结果页揭晓。每份回答可随时返回修改评分。</p>
      </div>
      <div class="stat-pill"><strong>${completed}/${state.reviewOrder.length}</strong>评分进度</div>
    </div>
    <div class="review-layout">
      <article class="review-paper">
        <div class="review-meta">
          <span class="blind-code">${blindLabel(state.currentReview)}</span>
          <span style="color:var(--muted);font-size:12px">${escapeHtml(testCase.title)}</span>
        </div>
        <div class="prompt-box">
          <strong>任务：</strong>
          <div class="math-content">${escapeHtml(testCase.prompt) || "请根据题目图片完成任务。"}</div>
          ${renderReviewImages(testCase.id)}
        </div>
        <div class="answer-text math-content">${escapeHtml(response.text)}</div>
      </article>
      <aside class="card score-panel">
        <div class="progress-wrap">
          <div style="display:flex;justify-content:space-between;font-size:12px"><strong>本轮完成度</strong><span>${progress}%</span></div>
          <div class="progress-line"><span style="width:${progress}%"></span></div>
        </div>
        <div class="score-form">
          ${dimensions.map((dimension) => scoreGroup(dimension, response.scores[dimension.id])).join("")}
          <div class="overall-row">
            <div class="score-group-head"><label>整体喜欢程度</label><span>最终选择的主要指标</span></div>
            ${scoreButtons("overall", response.overall)}
          </div>
          <label class="check-row">
            <input id="math-issue" type="checkbox" ${response.mathIssue ? "checked" : ""} />
            <span><strong>数学内容存在实质问题</strong><br />该回答将计入正确性未通过。</span>
          </label>
          <div class="field">
            <label for="review-note">评分备注</label>
            <textarea id="review-note" style="min-height:76px" placeholder="最喜欢的地方、希望调整的表达……">${escapeHtml(response.note)}</textarea>
          </div>
          <div class="review-actions">
            <button class="button ghost" id="previous-response" ${state.currentReview === 0 ? "disabled" : ""}>←</button>
            <button class="button" id="save-next">保存并查看下一份 →</button>
          </div>
        </div>
      </aside>
    </div>`;
  renderReviewMath(container);
  bindReviewEvents(response);
}

function scoreGroup(dimension, value) {
  return `
    <div class="score-group">
      <div class="score-group-head"><label>${dimension.name}</label><span>${dimension.hint}</span></div>
      ${scoreButtons(dimension.id, value)}
    </div>`;
}

function scoreButtons(field, value) {
  return `<div class="score-buttons" data-score-field="${field}">${Array.from(
    { length: 10 },
    (_, index) => {
      const score = index + 1;
      return `<button class="score-button ${value === score ? "is-selected" : ""}" data-score="${score}" type="button">${score}</button>`;
    },
  ).join("")}</div>`;
}

function bindReviewEvents(response) {
  document.querySelectorAll("[data-score-field]").forEach((group) => {
    group.addEventListener("click", (event) => {
      const button = event.target.closest("[data-score]");
      if (!button) return;
      const value = Number(button.dataset.score);
      const field = group.dataset.scoreField;
      if (field === "overall") response.overall = value;
      else response.scores[field] = value;
      group.querySelectorAll(".score-button").forEach((item) => item.classList.remove("is-selected"));
      button.classList.add("is-selected");
      saveState();
    });
  });
  document.querySelector("#math-issue").addEventListener("change", (event) => {
    response.mathIssue = event.target.checked;
    saveState();
  });
  document.querySelector("#review-note").addEventListener("input", (event) => {
    response.note = event.target.value;
    saveState();
  });
  document.querySelector("#previous-response").addEventListener("click", () => {
    state.currentReview = Math.max(0, state.currentReview - 1);
    saveState();
    renderReview();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  document.querySelector("#save-next").addEventListener("click", () => {
    if (!Number.isFinite(response.overall)) {
      showToast("请先填写整体喜欢程度");
      return;
    }
    const missing = dimensions.some((dimension) => !Number.isFinite(response.scores[dimension.id]));
    if (missing) {
      showToast("请完成五个维度的评分");
      return;
    }
    if (state.currentReview < state.reviewOrder.length - 1) {
      state.currentReview += 1;
      saveState();
      renderReview();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      saveState();
      showToast("本轮评分完成");
      setView("results");
    }
  });
}

function candidateStats(candidateId) {
  const responses = allResponses().filter(
    (item) => item.candidateId === candidateId && reviewed(item),
  );
  const valid = responses.filter((item) => !item.mathIssue);
  const overallValues = responses.map((item) => item.overall);
  const mean = average(overallValues);
  const variance = overallValues.length
    ? overallValues.reduce((sum, value) => sum + (value - mean) ** 2, 0) / overallValues.length
    : 0;
  const dimensionMeans = Object.fromEntries(
    dimensions.map((dimension) => [
      dimension.id,
      average(responses.map((item) => item.scores[dimension.id]).filter(Number.isFinite)),
    ]),
  );
  return {
    count: responses.length,
    total: allResponses().filter((item) => item.candidateId === candidateId && item.text.trim()).length,
    mean,
    min: overallValues.length ? Math.min(...overallValues) : 0,
    highRate: overallValues.length ? overallValues.filter((value) => value >= 8).length / overallValues.length : 0,
    standardDeviation: Math.sqrt(variance),
    correctnessRate: responses.length ? valid.length / responses.length : 0,
    dimensionMeans,
  };
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function formatNumber(value) {
  return Number.isFinite(value) ? value.toFixed(1) : "—";
}

function renderResults() {
  const container = document.querySelector("#view-results");
  const scored = allResponses().filter(reviewed);
  if (!scored.length) {
    container.innerHTML = `
      <div class="empty-state card">
        <strong>完成评分后，这里会出现比较结果</strong>
        平均分、最低分、高分率和波动将按候选 SKILL 自动汇总。
        <div style="margin-top:18px"><button class="button" id="go-review">前往评分</button></div>
      </div>`;
    document.querySelector("#go-review").addEventListener("click", () => setView("review"));
    return;
  }

  const ranking = state.candidates
    .map((candidate) => ({ candidate, stats: candidateStats(candidate.id) }))
    .sort((a, b) => b.stats.mean - a.stats.mean);
  const winner = ranking[0];
  const completed = scored.length;
  const total = allResponses().filter((item) => item.text.trim()).length;

  container.innerHTML = `
    <div class="page-heading">
      <div>
        <p class="eyebrow">Results · ${escapeHtml(state.experiment.round)}</p>
        <h1 class="page-title">让分数揭晓风格</h1>
        <p class="page-subtitle">平均分衡量整体偏好，最低分和波动反映输出下限与稳定性。数学正确率作为独立门槛显示。</p>
      </div>
      <div class="hero-stats">
        <div class="stat-pill"><strong>${completed}/${total}</strong>已评分</div>
        <div class="stat-pill"><strong>${state.cases.length}</strong>测试题</div>
      </div>
    </div>
    <section class="winner-card">
      <div>
        <p class="eyebrow">当前领先</p>
        <h2>${escapeHtml(winner.candidate.name)}</h2>
        <p>平均分 ${formatNumber(winner.stats.mean)} · 最低分 ${formatNumber(winner.stats.min)} · 数学正确率 ${Math.round(winner.stats.correctnessRate * 100)}%</p>
      </div>
      <div class="winner-score">${formatNumber(winner.stats.mean)}</div>
    </section>
    <div class="result-grid">
      ${ranking.map((item, index) => resultCard(item, index)).join("")}
    </div>
    <article class="card section-spacer">
      <div class="card-head">
        <h2>按测试题比较</h2>
        <button class="button secondary small" id="export-csv">导出评分 CSV</button>
      </div>
      <div class="table-wrap">${caseComparisonTable()}</div>
    </article>
  `;
  document.querySelector("#export-csv").addEventListener("click", exportCsv);
}

function resultCard(item, index) {
  const { candidate, stats } = item;
  return `
    <article class="card result-card">
      <div class="result-card-top">
        <h3 class="result-name">${escapeHtml(candidate.name)}</h3>
        <span class="result-rank">#${index + 1}</span>
      </div>
      <div class="result-score">${stats.count ? formatNumber(stats.mean) : "—"} <small>/ 10</small></div>
      <div class="metric-row"><span>最低分</span><strong>${stats.count ? formatNumber(stats.min) : "—"}</strong></div>
      <div class="metric-row"><span>8 分以上</span><strong>${Math.round(stats.highRate * 100)}%</strong></div>
      <div class="metric-row"><span>分数波动</span><strong>${formatNumber(stats.standardDeviation)}</strong></div>
      <div class="metric-row"><span>数学正确率</span><strong>${Math.round(stats.correctnessRate * 100)}%</strong></div>
      <div class="metric-row"><span>评分完成</span><strong>${stats.count}/${stats.total}</strong></div>
      <div class="dimension-bars">
        ${dimensions
          .map(
            (dimension) => `
            <div>
              <div class="bar-label"><span>${dimension.name}</span><strong>${formatNumber(stats.dimensionMeans[dimension.id])}</strong></div>
              <div class="bar-track"><span style="width:${stats.dimensionMeans[dimension.id] * 10}%"></span></div>
            </div>`,
          )
          .join("")}
      </div>
    </article>`;
}

function caseComparisonTable() {
  const head = state.candidates.map((candidate) => `<th>${escapeHtml(candidate.name)}</th>`).join("");
  const body = state.cases
    .map((testCase) => {
      const cells = state.candidates
        .map((candidate) => {
          const values = testCase.responses
            .filter((response) => response.candidateId === candidate.id && reviewed(response))
            .map((response) => response.overall);
          return `<td>${values.length ? formatNumber(average(values)) : "—"}</td>`;
        })
        .join("");
      return `<tr><td>${escapeHtml(testCase.title)}</td>${cells}</tr>`;
    })
    .join("");
  return `<table><thead><tr><th>测试题</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportJson() {
  download(
    `language-skill-${state.experiment.round.replaceAll(" ", "-").toLowerCase()}.json`,
    JSON.stringify(state, null, 2),
    "application/json",
  );
  showToast("实验数据已导出");
}

function exportCsv() {
  const header = [
    "测试题",
    "候选SKILL",
    "匿名回答",
    ...dimensions.map((item) => item.name),
    "整体喜欢程度",
    "数学问题",
    "备注",
  ];
  const rows = [];
  state.cases.forEach((testCase) => {
    testCase.responses.forEach((response) => {
      if (!reviewed(response)) return;
      const candidate = state.candidates.find((item) => item.id === response.candidateId);
      const blindIndex = state.reviewOrder.indexOf(response.id);
      rows.push([
        testCase.title,
        candidate?.name || response.candidateId,
        blindIndex >= 0 ? blindLabel(blindIndex) : response.id,
        ...dimensions.map((item) => response.scores[item.id] ?? ""),
        response.overall,
        response.mathIssue ? "是" : "否",
        response.note,
      ]);
    });
  });
  const csv = [header, ...rows]
    .map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","))
    .join("\n");
  download("language-skill-scores.csv", `\uFEFF${csv}`, "text/csv;charset=utf-8");
  showToast("评分表已导出");
}

function importJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!Array.isArray(imported.candidates) || !Array.isArray(imported.cases)) throw new Error();
      caseImages.clear();
      state = imported;
      saveState();
      setView("setup");
      showToast("实验数据已导入");
    } catch {
      showToast("文件格式无法识别");
    }
  };
  reader.readAsText(file);
}

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.view));
});
document.querySelectorAll("[data-nav]").forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    setView(link.dataset.nav);
  });
});
document.querySelector("#export-json").addEventListener("click", exportJson);
document.querySelector("#import-json").addEventListener("change", (event) => {
  const [file] = event.target.files;
  if (file) importJson(file);
  event.target.value = "";
});

renderSetup();
