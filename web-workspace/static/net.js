export function endpoint(...segments) {
  return `/api/${segments.map((part) => encodeURIComponent(part)).join("/")}`;
}

export async function request(url, { method = "GET", body, key, model } = {}) {
  const headers = { "X-MLA-Request": "1" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (key) headers["X-ECNU-Key"] = key;
  if (model) headers["X-ECNU-Model"] = model;
  let response;
  let data;
  try {
    response = await fetch(url, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin", cache: "no-store",
    });
    data = await response.json();
  } catch {
    throw new Error("无法连接本机学习助手。请重新打开新版快捷方式后重试。");
  }
  if (!response.ok) throw new Error(data.error || "操作未完成，请重试。");
  return data;
}

export function uploadPDF(course, file, title, role, progress) {
  const query = new URLSearchParams({ filename: file.name, title, role });
  return new Promise((resolve, reject) => {
    const http = new XMLHttpRequest();
    http.open("POST", `${endpoint("courses", course, "materials")}?${query}`);
    http.setRequestHeader("X-MLA-Request", "1");
    http.setRequestHeader("Content-Type", "application/pdf");
    http.responseType = "json";
    http.upload.addEventListener("progress", (event) => progress(event.lengthComputable ? event.loaded / event.total : null));
    http.upload.addEventListener("load", () => progress(1));
    http.addEventListener("error", () => reject(new Error("上传中断，请重试。")));
    http.addEventListener("load", () => {
      if (http.status >= 200 && http.status < 300) resolve(http.response);
      else reject(new Error(http.response?.error || "未能上传 PDF。"));
    });
    http.send(file);
  });
}

export function encodeImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve({ name: file.name, base64: reader.result.split(",", 2)[1] }));
    reader.addEventListener("error", () => reject(new Error("无法读取图片，请重新添加。")));
    reader.readAsDataURL(file);
  });
}
