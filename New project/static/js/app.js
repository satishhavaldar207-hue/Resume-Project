(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const templateNames = {
    modern: "Modern Professional", classic: "Classic Corporate", minimal: "Minimalist",
    creative: "Creative Designer", student: "Student Resume", fresher: "Fresher Resume",
    technical: "Technical Resume", executive: "Executive Resume",
  };
  const recordFields = {
    experience: [["role", "Job title"], ["company", "Company"], ["dates", "Dates"], ["description", "What you did"]],
    internships: [["role", "Internship title"], ["company", "Company"], ["dates", "Dates"], ["description", "What you did"]],
    education: [["school", "School / university"], ["degree", "Degree / field"], ["dates", "Dates"], ["details", "Details (optional)"]],
    projects: [["name", "Project name"], ["meta", "Role / tools (optional)"], ["description", "Description"]],
  };
  let csrfToken = $('meta[name="csrf-token"]').content;
  let user = null;
  let currentResume = null;
  let resumeData = {};
  let selectedTemplate = "modern";
  let pendingTemplate = "modern";
  let activeAuthMode = "login";
  let saveTimer = null;
  let savePromise = null;
  let saveQueued = false;
  let lastAssistantSuggestion = "";

  const blankData = () => ({
    name: "", role: "", email: "", phone: "", location: "", photo: "",
    summary: "", objective: "", experience: [], internships: [], education: [],
    projects: [], skills: "", softSkills: "", achievementsText: "",
    certificationsText: "", languagesText: "", hobbies: "", links: "",
  });
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const csrf = () => csrfToken;

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.method && options.method !== "GET" ? { "X-CSRFToken": csrf() } : {}),
        ...(options.headers || {}),
      },
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Something went wrong. Please try again.");
    if (result.csrf_token) csrfToken = result.csrf_token;
    return result;
  }

  function toast(message, error = false) {
    const node = document.createElement("div");
    node.className = `toast${error ? " error" : ""}`;
    node.textContent = message;
    $("#toastRegion").append(node);
    window.setTimeout(() => node.remove(), 3900);
  }

  function setAuthMode(mode) {
    activeAuthMode = mode;
    const register = mode === "register";
    $("#authTitle").textContent = register ? "Make room for what's next." : "Welcome back.";
    $("#authSubtitle").textContent = register ? "Create your account and start your story." : "Sign in and keep your story moving.";
    $("#authNameWrap").classList.toggle("hidden", !register);
    $("#authName").required = register;
    $("#authPassword").autocomplete = register ? "new-password" : "current-password";
    $("#authSubmit").innerHTML = `${register ? "Create account" : "Log in"} <i class="fa-solid fa-arrow-right"></i>`;
    $$(".auth-switch button").forEach((button) => button.classList.toggle("active", button.dataset.auth === mode));
    $("#authError").classList.add("hidden");
  }

  function openAuth(mode = "register", template = "modern") {
    pendingTemplate = template;
    setAuthMode(mode);
    $("#authModal").classList.remove("hidden");
    $("#authEmail").focus();
  }

  function setSignedIn(userInfo) {
    user = userInfo;
    document.querySelector("main").classList.add("hidden");
    $(".footer").classList.add("hidden");
    $("#workspace").classList.remove("hidden");
    $("#editor").classList.add("hidden");
    $("#logoutBtn").classList.remove("hidden");
    $("#loginOpen").classList.add("hidden");
    $("#signupOpen").classList.add("hidden");
    $(".main-nav").classList.add("hidden");
    $("#welcomeName").textContent = user.name.split(/\s+/)[0] || "there";
    loadResumes();
  }

  function setSignedOut() {
    user = null;
    currentResume = null;
    document.querySelector("main").classList.remove("hidden");
    $(".footer").classList.remove("hidden");
    $("#workspace").classList.add("hidden");
    $("#editor").classList.add("hidden");
    $("#logoutBtn").classList.add("hidden");
    $("#loginOpen").classList.remove("hidden");
    $("#signupOpen").classList.remove("hidden");
    $(".main-nav").classList.remove("hidden");
  }

  function textOrDash(value) {
    return value ? escapeHtml(value) : "";
  }

  function readForm() {
    const data = { ...resumeData };
    $$("[data-field]").forEach((input) => { data[input.dataset.field] = input.value.trim(); });
    for (const kind of Object.keys(recordFields)) {
      data[kind] = $$(".record-card", $(`#${kind}Fields`)).map((card) => {
        const record = {};
        $$("[data-record-field]", card).forEach((input) => { record[input.dataset.recordField] = input.value.trim(); });
        return record;
      });
    }
    data.design = {
      accent: $("#accentColor").value,
      font: $("#fontChoice").value,
      size: Number($("#fontSize").value),
    };
    return data;
  }

  function updateForm() {
    $$("[data-field]").forEach((input) => { input.value = resumeData[input.dataset.field] || ""; });
    const design = resumeData.design || {};
    $("#accentColor").value = /^#[0-9a-f]{6}$/i.test(design.accent || "") ? design.accent : "#6855d9";
    $("#fontChoice").value = ["DM Sans", "Manrope", "Georgia", "Arial"].includes(design.font) ? design.font : "DM Sans";
    $("#fontSize").value = Math.max(12, Math.min(17, Number(design.size) || 14));
    $("#fontSizeLabel").textContent = `${$("#fontSize").value}px`;
    $("#publishBtn").innerHTML = currentResume?.published
      ? '<i class="fa-solid fa-globe"></i> <span>Portfolio live</span>'
      : '<i class="fa-solid fa-globe"></i> <span>Publish portfolio</span>';
    for (const kind of Object.keys(recordFields)) renderRecords(kind);
    renderPreview();
    updateCompletion();
  }

  function renderRecords(kind) {
    const container = $(`#${kind}Fields`);
    container.innerHTML = "";
    (resumeData[kind] || []).forEach((record, index) => {
      const card = document.createElement("div");
      card.className = "record-card";
      const label = kind === "experience" ? "Role" : kind === "internships" ? "Internship" : kind === "education" ? "Education" : "Project";
      card.innerHTML = `<div class="record-card-header"><b>${label} ${index + 1}</b><button class="delete-record" type="button" aria-label="Remove ${label}"><i class="fa-regular fa-trash-can"></i></button></div><div class="record-grid">${recordFields[kind].map(([key, title]) => `<label>${title}${key === "description" || key === "details" ? `<textarea rows="2" data-record-field="${key}" placeholder="${title}">${escapeHtml(record[key])}</textarea>` : `<input data-record-field="${key}" value="${escapeHtml(record[key])}" placeholder="${title}">`}</label>`).join("")}</div>`;
      $(".delete-record", card).addEventListener("click", () => {
        resumeData[kind].splice(index, 1);
        renderRecords(kind);
        renderPreview();
        scheduleSave();
      });
      container.append(card);
    });
  }

  function section(title, content) {
    if (!content) return "";
    return `<section class="resume-section"><h2 class="resume-section-title">${title}</h2>${content}</section>`;
  }

  function listRecords(records, kind) {
    return (records || []).filter((item) => Object.values(item).some(Boolean)).map((item) => {
      const heading = item.role || item.school || item.name || "";
      const sub = kind === "education" ? item.degree : item.company;
      return `<div class="resume-item"><div class="resume-item-head"><b>${escapeHtml(heading)}</b><time>${escapeHtml(item.dates)}</time></div>${sub ? `<div class="resume-item-sub">${escapeHtml(sub)}</div>` : ""}${item.meta ? `<div class="resume-item-sub">${escapeHtml(item.meta)}</div>` : ""}${item.description || item.details ? `<p>${escapeHtml(item.description || item.details)}</p>` : ""}</div>`;
    }).join("");
  }

  function safePhoto(url) {
    try {
      const parsed = new URL(url, window.location.href);
      return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : "";
    } catch { return ""; }
  }

  function renderPreview() {
    const data = resumeData;
    const preview = $("#resumePreview");
    if (!preview) return;
    preview.dataset.template = selectedTemplate;
    preview.style.setProperty("--resume-accent", $("#accentColor")?.value || "#6855d9");
    preview.style.setProperty("--resume-size", `${$("#fontSize")?.value || 14}px`);
    preview.style.fontFamily = $("#fontChoice")?.value || "DM Sans";
    const name = data.name || "Your name";
    const photo = safePhoto(data.photo);
    const contact = [data.email, data.phone, data.location].filter(Boolean).map(escapeHtml).join("<span></span>");
    const skills = [data.skills, data.softSkills].filter(Boolean).join(",").split(",").map((skill) => skill.trim()).filter(Boolean);
    const achievements = data.achievementsText ? data.achievementsText.split(/\n|,(?!\s)/).map((item) => item.trim()).filter(Boolean).map((item) => `<p>• ${escapeHtml(item)}</p>`).join("") : "";
    const certs = data.certificationsText ? data.certificationsText.split(",").map((item) => item.trim()).filter(Boolean).map((item) => `<p>${escapeHtml(item)}</p>`).join("") : "";
    const langs = data.languagesText ? data.languagesText.split(",").map((item) => item.trim()).filter(Boolean).map((item) => `<p>${escapeHtml(item)}</p>`).join("") : "";
    preview.innerHTML = `<header class="resume-head${photo ? "" : " no-photo"}">${photo ? `<img class="resume-photo" src="${escapeHtml(photo)}" alt="">` : ""}<div><h1 class="resume-name">${escapeHtml(name)}</h1><div class="resume-role">${escapeHtml(data.role || "Professional title")}</div>${contact ? `<div class="resume-contact">${contact}</div>` : ""}</div></header>
      ${section("Profile", `<p>${textOrDash(data.summary || "Your professional summary will appear here.")}</p>`)}
      ${data.objective ? section("Career objective", `<p>${escapeHtml(data.objective)}</p>`) : ""}
      ${section("Experience", listRecords(data.experience, "experience"))}
      ${section("Internship experience", listRecords(data.internships, "internships"))}
      ${section("Education", listRecords(data.education, "education"))}
      ${section("Projects", listRecords(data.projects, "projects"))}
      ${section("Skills", `<div class="resume-skills">${(skills.length ? skills : ["Your skills"]).map((skill) => `<span>${escapeHtml(skill)}</span>`).join("")}</div>`)}
      ${section("Achievements", achievements)}
      ${section("Certifications", certs)}
      ${section("Languages", langs)}
      ${data.hobbies ? section("Interests", `<p>${escapeHtml(data.hobbies)}</p>`) : ""}
      ${data.links ? section("Links", `<p>${escapeHtml(data.links)}</p>`) : ""}`;
  }

  function updateCompletion() {
    const filled = ["name", "role", "email", "summary", "education", "skills"].filter((key) => {
      const value = resumeData[key];
      return Array.isArray(value) ? value.length > 0 : Boolean(value);
    }).length;
    const percent = Math.round(filled / 6 * 100);
    $("#completion").textContent = `${percent}%`;
    $("#completionBar").style.width = `${percent}%`;
  }

  function scheduleSave() {
    if (!currentResume) return;
    resumeData = readForm();
    renderPreview();
    updateCompletion();
    $("#saveState").textContent = "Saving…";
    $("#saveState").classList.add("saving");
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveCurrent, 650);
  }

  async function saveCurrent() {
    if (!currentResume) return;
    resumeData = readForm();
    if (savePromise) {
      saveQueued = true;
      return savePromise;
    }
    savePromise = (async () => {
      do {
        saveQueued = false;
        const payload = {
          title: $("#resumeTitle").value.trim() || "My resume",
          data: readForm(),
          template: selectedTemplate,
          published: currentResume.published,
        };
        try {
          const result = currentResume.id
            ? await api(`/api/resumes/${currentResume.id}`, { method: "PUT", body: JSON.stringify(payload) })
            : await api("/api/resumes", { method: "POST", body: JSON.stringify(payload) });
          currentResume = result.resume;
          $("#saveState").textContent = "Saved";
          $("#saveState").classList.remove("saving");
        } catch (error) {
          $("#saveState").textContent = "Not saved";
          $("#saveState").classList.remove("saving");
          toast(error.message, true);
          saveQueued = false;
        }
      } while (saveQueued);
    })();
    await savePromise;
    savePromise = null;
    loadResumes();
  }

  async function loadResumes() {
    try {
      const result = await api("/api/resumes");
      const resumes = result.resumes;
      $("#resumeCount").textContent = resumes.length;
      $("#panelResumeCount").textContent = `${resumes.length} ${resumes.length === 1 ? "resume" : "resumes"}`;
      if (resumes.length) {
        const latest = resumes[0].data || {};
        const completedFields = ["name", "role", "email", "summary", "education", "skills"]
          .filter((key) => Array.isArray(latest[key]) ? latest[key].length > 0 : Boolean(latest[key])).length;
        const percent = Math.round(completedFields / 6 * 100);
        $("#completion").textContent = `${percent}%`;
        $("#completionBar").style.width = `${percent}%`;
        const date = new Date(resumes[0].updated_at);
        $("#lastEdited").textContent = Number.isNaN(date.getTime()) ? "Recently" : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      } else {
        $("#completion").textContent = "0%";
        $("#completionBar").style.width = "0%";
        $("#lastEdited").textContent = "Not yet";
      }
      const list = $("#resumeList");
      if (!resumes.length) {
        list.innerHTML = `<div class="empty-state"><i class="fa-regular fa-file-lines"></i><h4>Your first resume starts here</h4><p>Choose a template, then add your experience and strengths.</p><button class="button button-outline" id="emptyCreate">Create your first resume</button></div>`;
        $("#emptyCreate").addEventListener("click", () => createResume());
        return;
      }
      list.innerHTML = resumes.map((resume) => `<article class="resume-row"><span class="resume-thumb"></span><span class="resume-row-info"><b>${escapeHtml(resume.title)}</b><small>${escapeHtml(templateNames[resume.template] || "Resume")} · ${new Date(resume.updated_at).toLocaleDateString()}</small></span><span class="resume-row-actions"><button data-edit="${resume.id}" aria-label="Edit resume"><i class="fa-regular fa-pen-to-square"></i></button><button data-portfolio="${resume.id}" aria-label="Open portfolio" title="${resume.published ? "Open portfolio" : "Publish in editor"}"><i class="fa-solid fa-globe"></i></button><button data-delete="${resume.id}" aria-label="Delete resume"><i class="fa-regular fa-trash-can"></i></button></span></article>`).join("");
      $$("[data-edit]", list).forEach((button) => button.addEventListener("click", () => openResume(Number(button.dataset.edit))));
      $$("[data-portfolio]", list).forEach((button) => button.addEventListener("click", () => {
        const resume = resumes.find((item) => item.id === Number(button.dataset.portfolio));
        if (resume?.published) window.open(`/p/${resume.id}`, "_blank", "noopener,noreferrer");
        else openResume(Number(button.dataset.portfolio));
      }));
      $$("[data-delete]", list).forEach((button) => button.addEventListener("click", () => deleteResume(Number(button.dataset.delete))));
    } catch (error) {
      toast(error.message, true);
    }
  }

  function setTemplate(template) {
    selectedTemplate = templateNames[template] ? template : "modern";
    $$(".design-choice").forEach((button) => button.classList.toggle("active", button.dataset.template === selectedTemplate));
    renderPreview();
    scheduleSave();
  }

  function renderDesignChoices() {
    $("#designTemplates").innerHTML = Object.entries(templateNames).map(([key, label]) => `<button type="button" class="design-choice${selectedTemplate === key ? " active" : ""}" data-template="${key}">${label}</button>`).join("");
    $$(".design-choice").forEach((button) => button.addEventListener("click", () => setTemplate(button.dataset.template)));
  }

  function openEditor() {
    $("#workspace").classList.add("hidden");
    $("#editor").classList.remove("hidden");
    $("#editor").scrollIntoView({ block: "start" });
    renderDesignChoices();
    updateForm();
    $$(".editor-tab").forEach((button) => button.classList.toggle("active", button.dataset.tab === "details"));
    $$(".tab-content").forEach((panel) => panel.classList.toggle("active", panel.id === "tab-details"));
  }

  async function createResume(template = pendingTemplate) {
    selectedTemplate = templateNames[template] ? template : "modern";
    currentResume = { id: null, title: "My resume", published: false };
    resumeData = blankData();
    $("#resumeTitle").value = currentResume.title;
    $("#accentColor").value = "#6855d9";
    $("#fontChoice").value = "DM Sans";
    $("#fontSize").value = "14";
    $("#fontSizeLabel").textContent = "14px";
    openEditor();
    await saveCurrent();
    if (currentResume?.id) toast("Your new resume is ready to edit.");
  }

  async function openResume(id) {
    try {
      const result = await api(`/api/resumes/${id}`);
      currentResume = result.resume;
      resumeData = { ...blankData(), ...currentResume.data };
      selectedTemplate = currentResume.template;
      $("#resumeTitle").value = currentResume.title;
      openEditor();
    } catch (error) {
      toast(error.message, true);
    }
  }

  async function deleteResume(id) {
    if (!window.confirm("Delete this resume? This cannot be undone.")) return;
    try {
      await api(`/api/resumes/${id}`, { method: "DELETE" });
      if (currentResume?.id === id) {
        currentResume = null;
        $("#editor").classList.add("hidden");
        $("#workspace").classList.remove("hidden");
      }
      toast("Resume deleted.");
      loadResumes();
    } catch (error) { toast(error.message, true); }
  }

  function showEditorTab(tab) {
    $$(".editor-tab").forEach((button) => button.classList.toggle("active", button.dataset.tab === tab));
    $$(".tab-content").forEach((panel) => panel.classList.toggle("active", panel.id === `tab-${tab}`));
  }

  async function runAssistant(task, text) {
    if (!text.trim()) {
      toast("Add a few notes or a draft first.", true);
      return;
    }
    const button = $("#generateBtn");
    const old = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Working on it…';
    $("#assistantResult").classList.add("hidden");
    try {
      const result = await api("/api/assistant", {
        method: "POST",
        body: JSON.stringify({ task, text }),
      });
      lastAssistantSuggestion = result.suggestion;
      $("#assistantResult").innerHTML = `<div>${escapeHtml(result.suggestion)}</div><small>Suggestion from ${escapeHtml(result.source)}. Review for accuracy before using.</small><button class="apply-result" type="button">Use this in my resume <i class="fa-solid fa-arrow-right"></i></button>`;
      $("#assistantResult").classList.remove("hidden");
      $(".apply-result", $("#assistantResult")).addEventListener("click", () => {
        const target = task === "summary" || task === "objective" ? task : "summary";
        const field = $(`[data-field="${target}"]`);
        field.value = lastAssistantSuggestion;
        resumeData[target] = lastAssistantSuggestion;
        renderPreview();
        scheduleSave();
        showEditorTab("details");
        toast("Added to your resume. Feel free to edit it.");
      });
    } catch (error) {
      toast(error.message, true);
    } finally {
      button.disabled = false;
      button.innerHTML = old;
    }
  }

  async function publishResume() {
    if (!currentResume?.id) return;
    try {
      await saveCurrent();
      const result = await api(`/api/resumes/${currentResume.id}`, {
        method: "PUT",
        body: JSON.stringify({
          title: $("#resumeTitle").value.trim() || "My resume",
          data: readForm(),
          template: selectedTemplate,
          published: !currentResume.published,
        }),
      });
      currentResume = result.resume;
      if (currentResume.published) {
        const url = `${window.location.origin}/p/${currentResume.id}`;
        try { await navigator.clipboard.writeText(url); } catch {}
        toast("Portfolio published. Its link was copied if clipboard access is available.");
        $("#publishBtn").innerHTML = '<i class="fa-solid fa-globe"></i> <span>Portfolio live</span>';
      } else {
        toast("Portfolio is now private.");
        $("#publishBtn").innerHTML = '<i class="fa-solid fa-globe"></i> <span>Publish portfolio</span>';
      }
    } catch (error) { toast(error.message, true); }
  }

  function observeReveals() {
    const targets = $$(".reveal");
    if (!("IntersectionObserver" in window)) {
      targets.forEach((element) => element.classList.add("visible"));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    targets.forEach((element) => observer.observe(element));
  }

  $("#themeToggle").addEventListener("click", () => {
    const enabled = document.body.classList.toggle("dark");
    localStorage.setItem("resume-studio-theme", enabled ? "dark" : "light");
    $("#themeToggle").innerHTML = enabled ? '<i class="fa-regular fa-sun"></i>' : '<i class="fa-regular fa-moon"></i>';
  });
  if (localStorage.getItem("resume-studio-theme") === "dark") {
    document.body.classList.add("dark");
    $("#themeToggle").innerHTML = '<i class="fa-regular fa-sun"></i>';
  }

  $("#signupOpen").addEventListener("click", () => openAuth("register"));
  $("#loginOpen").addEventListener("click", () => openAuth("login"));
  $("#heroStart").addEventListener("click", () => openAuth(user ? "login" : "register"));
  $("#bottomStart").addEventListener("click", () => openAuth(user ? "login" : "register"));
  $("#authClose").addEventListener("click", () => $("#authModal").classList.add("hidden"));
  $("#authModal").addEventListener("click", (event) => {
    if (event.target === $("#authModal")) $("#authModal").classList.add("hidden");
  });
  $$(".auth-switch button").forEach((button) => button.addEventListener("click", () => setAuthMode(button.dataset.auth)));
  $("#authForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("#authError").classList.add("hidden");
    const endpoint = activeAuthMode === "register" ? "/api/register" : "/api/login";
    const payload = { email: $("#authEmail").value, password: $("#authPassword").value };
    if (activeAuthMode === "register") payload.name = $("#authName").value;
    $("#authSubmit").disabled = true;
    try {
      const result = await api(endpoint, { method: "POST", body: JSON.stringify(payload) });
      $("#authModal").classList.add("hidden");
      setSignedIn(result.user);
      if (activeAuthMode === "register" || pendingTemplate !== "modern") await createResume(pendingTemplate);
      $("#authForm").reset();
    } catch (error) {
      $("#authError").textContent = error.message;
      $("#authError").classList.remove("hidden");
    } finally {
      $("#authSubmit").disabled = false;
    }
  });
  $("#logoutBtn").addEventListener("click", async () => {
    try {
      await api("/api/logout", { method: "POST", body: "{}" });
      setSignedOut();
      const result = await api("/api/me");
      csrfToken = result.csrf_token;
    } catch (error) { toast(error.message, true); }
  });
  $("#newResume").addEventListener("click", () => createResume("modern"));
  $("#backDashboard").addEventListener("click", async () => {
    if (saveTimer) {
      window.clearTimeout(saveTimer);
      await saveCurrent();
    }
    $("#editor").classList.add("hidden");
    $("#workspace").classList.remove("hidden");
    loadResumes();
  });
  $("#printBtn").addEventListener("click", async () => {
    if (saveTimer) window.clearTimeout(saveTimer);
    await saveCurrent();
    window.print();
  });
  $("#publishBtn").addEventListener("click", publishResume);
  $("#resumeTitle").addEventListener("input", scheduleSave);
  $("#accentColor").addEventListener("input", () => { renderPreview(); scheduleSave(); });
  $("#fontChoice").addEventListener("change", () => { renderPreview(); scheduleSave(); });
  $("#fontSize").addEventListener("input", (event) => {
    $("#fontSizeLabel").textContent = `${event.target.value}px`;
    renderPreview();
  });
  $("#fontSize").addEventListener("change", scheduleSave);
  $("#editor").addEventListener("input", (event) => {
    if (event.target.matches("[data-field], [data-record-field]")) scheduleSave();
  });
  $$(".add-record").forEach((button) => button.addEventListener("click", () => {
    const kind = button.dataset.kind;
    resumeData[kind] = [...(resumeData[kind] || []), {}];
    renderRecords(kind);
    renderPreview();
    scheduleSave();
  }));
  $$(".editor-tab").forEach((button) => button.addEventListener("click", () => showEditorTab(button.dataset.tab)));
  $$(".use-ai").forEach((button) => button.addEventListener("click", () => {
    showEditorTab("assistant");
    $("#assistantTask").value = button.dataset.task;
    $("#assistantInput").value = $(`[data-field="${button.dataset.target}"]`).value;
    $("#assistantInput").focus();
  }));
  $("#generateBtn").addEventListener("click", () => runAssistant($("#assistantTask").value, $("#assistantInput").value));
  $("#openAssistant").addEventListener("click", () => {
    if (currentResume) {
      openEditor();
      showEditorTab("assistant");
    } else {
      createResume("modern").then(() => showEditorTab("assistant"));
    }
  });
  $("#mobileMenu").addEventListener("click", () => $(".main-nav").classList.toggle("open"));
  $$(".main-nav a").forEach((link) => link.addEventListener("click", () => $(".main-nav").classList.remove("open")));
  $$(".template-tile").forEach((tile) => tile.addEventListener("click", () => openAuth("register", tile.dataset.template)));

  async function initialize() {
    observeReveals();
    try {
      const result = await api("/api/me");
      csrfToken = result.csrf_token;
      if (result.user) setSignedIn(result.user);
    } catch (error) {
      toast(error.message, true);
    }
  }
  initialize();
})();
