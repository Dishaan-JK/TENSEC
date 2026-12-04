const API_BASE_URL = "http://127.0.0.1:8000";
let tasks = [];
let editingId = null;
let currentUser = null;
let editingSteps = [];
let searchTerm = "";
let searchTimer = null;

const taskForm = document.getElementById("taskForm");
const taskModal = document.getElementById("taskModal");
const dashboardMessage = document.getElementById("dashboardMessage");

document.getElementById("todayDate").textContent = new Date().toLocaleDateString("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
});

async function apiRequest(path, options = {}) {
    const headers = new Headers(options.headers || {});
    if (options.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
    }

    const response = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers,
        credentials: "include"
    });
    const contentType = response.headers.get("content-type") || "";
    const responseText = response.status === 204 ? "" : await response.text();
    const payload = responseText && contentType.includes("application/json")
        ? JSON.parse(responseText)
        : null;

    if (response.status === 401) {
        window.location.replace("main.html");
        throw new Error("Your session has ended. Please sign in again.");
    }
    if (!response.ok) {
        throw new Error(payload?.detail || "The request failed. Please try again.");
    }
    return payload;
}

function showMessage(message = "", isError = false) {
    dashboardMessage.textContent = message;
    dashboardMessage.classList.toggle("is-error", isError);
}

function dateOnly(value) {
    return value ? String(value).slice(0, 10) : "";
}

function parseSteps(value) {
    if (!value) return [];
    try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) {
            return parsed.map((step) => ({
                text: String(typeof step === "string" ? step : step?.text ?? "").slice(0, 500),
                completed: Boolean(typeof step === "object" && step?.completed)
            })).filter((step) => step.text.trim()).slice(0, 20);
        }
    } catch {
        // Older PocketBase editor values are treated as plain text below.
    }

    const parsedDocument = new DOMParser().parseFromString(String(value), "text/html");
    const legacyBlocks = [...parsedDocument.body.children]
        .map((element) => element.textContent.trim())
        .filter(Boolean);
    const legacyText = legacyBlocks.length
        ? legacyBlocks.join("\n")
        : parsedDocument.body.textContent || String(value);
    return legacyText.split(/\r?\n/)
        .map((text) => text.trim())
        .filter(Boolean)
        .slice(0, 20)
        .map((text) => ({ text: text.slice(0, 500), completed: false }));
}

function progressFromSteps(steps) {
    const countedSteps = steps.filter((step) => step.text.trim());
    if (!countedSteps.length) return null;
    const completedCount = countedSteps.filter((step) => step.completed).length;
    return Math.round((completedCount / countedSteps.length) * 100);
}

function syncProgressFromStepEditor() {
    const progressInput = document.getElementById("progress");
    const stepProgress = progressFromSteps(editingSteps);
    if (stepProgress === null) {
        progressInput.readOnly = false;
        return;
    }
    progressInput.value = stepProgress;
    progressInput.readOnly = true;
}

function mapRecord(record) {
    const steps = parseSteps(record.Steps);
    const storedProgress = Math.min(100, Math.max(0, Number(record.Progress) || 0));
    const progress = progressFromSteps(steps) ?? storedProgress;
    const completed = steps.length
        ? progress >= 100
        : Boolean(record.Completed_State) || progress >= 100;
    return {
        id: record.id,
        name: record.Name || "Untitled task",
        description: record.Content || "",
        steps,
        start: dateOnly(record.Start_Date),
        due: dateOnly(record.Deadline),
        priority: ["Low", "Medium", "High"].includes(record.Priority)
            ? record.Priority
            : "Medium",
        progress,
        status: completed ? "Completed" : progress > 0 ? "In-progress" : "Not started",
        completed,
        deleted: Boolean(record.Deleted),
        updated: record.updated || record.created || ""
    };
}

async function loadTasks() {
    const query = new URLSearchParams({ per_page: "100" });
    if (searchTerm) query.set("search", searchTerm);
    const response = await apiRequest(`/api/tasks?${query.toString()}`);
    tasks = (response.items || []).map(mapRecord);
    renderTasks();
}

function toggleSidebar() {
    document.getElementById("sidebar").classList.toggle("expanded");
}

function showSection(section) {
    document.querySelectorAll(".page-section").forEach((page) => {
        page.classList.add("hidden");
    });
    document.getElementById(section)?.classList.remove("hidden");
    renderTasks();
    if (section === "weeklyReport") renderWeeklyReport();
}

function openTaskForm(id = null) {
    editingId = id;
    taskForm.reset();
    document.getElementById("formTitle").textContent = id ? "Edit Task" : "Create a Task";

    if (id) {
        const task = tasks.find((item) => item.id === id);
        if (!task) return;
        document.getElementById("taskName").value = task.name;
        document.getElementById("taskDescription").value = task.description;
        editingSteps = task.steps.map((step) => ({ ...step }));
        document.getElementById("startDate").value = task.start;
        document.getElementById("dueDate").value = task.due;
        document.getElementById("priority").value = task.priority;
        document.getElementById("progress").value = task.progress;
    } else {
        editingSteps = [];
        const localNow = new Date();
        localNow.setMinutes(localNow.getMinutes() - localNow.getTimezoneOffset());
        const today = localNow.toISOString().slice(0, 10);
        document.getElementById("startDate").value = today;
        document.getElementById("dueDate").value = today;
        document.getElementById("progress").value = 0;
        document.getElementById("priority").value = "Medium";
    }

    renderStepEditor();
    taskModal.classList.remove("hidden");
    document.getElementById("taskName").focus();
}

function closeTaskForm() {
    taskModal.classList.add("hidden");
    editingId = null;
    editingSteps = [];
}

function renderStepEditor(focusLast = false) {
    const editor = document.getElementById("stepEditor");
    const addStepButton = document.getElementById("addStepButton");
    editor.replaceChildren();
    addStepButton.disabled = editingSteps.length >= 20;

    if (!editingSteps.length) {
        const emptyMessage = document.createElement("p");
        emptyMessage.className = "step-empty-message";
        emptyMessage.textContent = "No steps added yet.";
        editor.append(emptyMessage);
    }

    editingSteps.forEach((step, index) => {
        const row = document.createElement("div");
        row.className = "step-edit-row";

        const completionLabel = document.createElement("label");
        completionLabel.className = "step-edit-check";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = step.completed;
        checkbox.setAttribute("aria-label", `Mark step ${index + 1} complete`);
        checkbox.addEventListener("change", () => {
            editingSteps[index].completed = checkbox.checked;
            syncProgressFromStepEditor();
        });
        completionLabel.append(checkbox);

        const input = document.createElement("input");
        input.type = "text";
        input.maxLength = 500;
        input.value = step.text;
        input.placeholder = `Step ${index + 1}`;
        input.setAttribute("aria-label", `Step ${index + 1} description`);
        input.addEventListener("input", () => {
            editingSteps[index].text = input.value;
            syncProgressFromStepEditor();
        });

        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "step-remove-btn";
        removeButton.textContent = "Remove";
        removeButton.addEventListener("click", () => {
            editingSteps.splice(index, 1);
            renderStepEditor();
            syncProgressFromStepEditor();
        });

        row.append(completionLabel, input, removeButton);
        editor.append(row);
    });

    syncProgressFromStepEditor();

    if (focusLast && editingSteps.length) {
        editor.querySelectorAll('input[type="text"]')[editingSteps.length - 1]?.focus();
    }
}

document.getElementById("addStepButton").addEventListener("click", () => {
    if (editingSteps.length >= 20) return;
    editingSteps.push({ text: "", completed: false });
    showMessage("");
    renderStepEditor(true);
});

function taskPayload() {
    const name = document.getElementById("taskName").value.trim();
    const content = document.getElementById("taskDescription").value.trim();
    const steps = editingSteps
        .map((step) => ({ text: step.text.trim(), completed: Boolean(step.completed) }))
        .filter((step) => step.text);
    const start = document.getElementById("startDate").value;
    const due = document.getElementById("dueDate").value;
    const priority = document.getElementById("priority").value;
    const manualProgress = Math.max(0, Math.min(100, Number(document.getElementById("progress").value) || 0));
    const progress = progressFromSteps(steps) ?? manualProgress;

    if (due < start) {
        throw new Error("Due date cannot be before the start date.");
    }

    return {
        Name: name,
        Content: content,
        Start_Date: start,
        Deadline: due,
        Steps: JSON.stringify(steps),
        Priority: priority,
        Progress: progress
    };
}

taskForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!taskForm.reportValidity()) return;

    const submitButton = taskForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    showMessage("");

    try {
        const wasEditing = editingId !== null;
        const payload = taskPayload();
        const path = editingId
            ? `/api/tasks/${encodeURIComponent(editingId)}`
            : "/api/tasks";
        await apiRequest(path, {
            method: editingId ? "PATCH" : "POST",
            body: JSON.stringify(payload)
        });
        closeTaskForm();
        await loadTasks();
        showMessage(wasEditing ? "Task updated." : "Task saved to your account.");
    } catch (error) {
        showMessage(error.message || "Could not save the task.", true);
    } finally {
        submitButton.disabled = false;
    }
});

async function deleteTask(id) {
    if (!confirm("Delete this task? It will remain available in Task History.")) return;
    try {
        await apiRequest(`/api/tasks/${encodeURIComponent(id)}`, {
            method: "DELETE"
        });
        await loadTasks();
        showMessage("Task deleted and saved to history.");
    } catch (error) {
        showMessage(error.message || "Could not delete the task.", true);
    }
}

async function completeTask(id) {
    try {
        await apiRequest(`/api/tasks/${encodeURIComponent(id)}`, {
            method: "PATCH",
            body: JSON.stringify({ Progress: 100 })
        });
        await loadTasks();
        showMessage("Task marked complete.");
    } catch (error) {
        showMessage(error.message || "Could not update the task.", true);
    }
}

function daysLeft(date) {
    if (!date) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due = new Date(`${date}T00:00:00`);
    return Math.ceil((due - today) / 86400000);
}

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function renderTaskCard(task, { historyCard = false } = {}) {
    const remaining = daysLeft(task.due);
    const deadlineText = remaining === null
        ? "No deadline"
        : remaining < 0
            ? `Overdue by ${Math.abs(remaining)} days`
            : remaining === 0
                ? "Due today"
                : `${remaining} days left`;
    const safeId = escapeHTML(task.id);
    const steps = task.steps.length
        ? `<section class="task-steps" aria-label="Steps checklist">
            <h4>Steps</h4>
            <ol class="task-step-list">
                ${task.steps.map((step, index) => `
                    <li class="task-step-item ${step.completed ? "is-complete" : ""}">
                        <span class="task-step-number" aria-hidden="true">${index + 1}</span>
                        <label class="task-step-label">
                            <input type="checkbox" data-step-task-id="${safeId}" data-step-index="${index}"
                                aria-label="Mark step ${index + 1}: ${escapeHTML(step.text)} complete"
                                ${step.completed ? "checked" : ""} ${historyCard ? "disabled" : ""}>
                            <span>${escapeHTML(step.text)}</span>
                        </label>
                    </li>`).join("")}
            </ol>
        </section>`
        : "";
    const deleteButton = historyCard ? "" : `
        <button type="button" class="task-delete-btn" data-action="delete" data-id="${safeId}"
            aria-label="Delete ${escapeHTML(task.name)}" title="Delete task">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3" />
            </svg>
        </button>`;
    const actions = historyCard ? "" : `
        <div class="task-actions">
            <button type="button" data-action="edit" data-id="${safeId}">Edit</button>
            ${!task.completed ? `<button type="button" data-action="complete" data-id="${safeId}">Complete</button>` : ""}
        </div>`;

    return `
        <article class="task-card">
            <div class="task-card-header">
                <h3>${escapeHTML(task.name)}</h3>
                ${historyCard ? '<span class="task-history-label">Deleted</span>' : deleteButton}
            </div>
            <p>${escapeHTML(task.description)}</p>
            ${steps}
            <div class="task-details">
                ${task.start ? `<span>Start: ${escapeHTML(task.start)}</span>` : ""}
                <span>Deadline: ${escapeHTML(task.due || "Not set")}</span>
                <span class="priority ${escapeHTML(task.priority)}">${escapeHTML(task.priority)} Priority</span>
                <span>${escapeHTML(deadlineText)}</span>
                <span>${escapeHTML(task.status)}</span>
                ${task.deleted ? `<span>Deleted: ${escapeHTML(task.updated.slice(0, 10))}</span>` : ""}
            </div>
            <div class="progress-track" role="progressbar" aria-label="Task completion" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${task.progress}">
                <div class="progress-fill" style="width:${task.progress}%"></div>
            </div>
            <p>${task.progress}% completed</p>
            ${actions}
        </article>`;
}

function putCards(elementId, list, emptyMessage, options) {
    const element = document.getElementById(elementId);
    element.innerHTML = list.length
        ? list.map((task) => renderTaskCard(task, options)).join("")
        : `<div class="empty-message">${escapeHTML(emptyMessage)}</div>`;
}

function renderTasks() {
    const activeTasks = tasks.filter((task) => !task.deleted);
    const deletedTasks = tasks.filter((task) => task.deleted);

    putCards("taskList", activeTasks, searchTerm ? "No tasks match your search." : "No tasks found. Add a new task!");
    putCards("allTasks", activeTasks, "No tasks yet.");
    putCards("upcomingTasks", activeTasks
        .filter((task) => !task.completed)
        .sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")), "No upcoming tasks.");
    putCards("completedTasks", activeTasks.filter((task) => task.completed), "No completed tasks yet.");
    putCards("historyTasks", deletedTasks, "Your deleted tasks will appear here.", { historyCard: true });

    document.getElementById("totalCount").textContent = activeTasks.length;
    document.getElementById("notStartedCount").textContent = activeTasks.filter((task) => task.progress === 0).length;
    document.getElementById("inProgressCount").textContent = activeTasks.filter((task) => task.progress > 0 && !task.completed).length;
    document.getElementById("completedCount").textContent = activeTasks.filter((task) => task.completed).length;
    renderDashboardNotifications(activeTasks);
    renderDeadlineOverview(activeTasks);
    renderAlerts(activeTasks);
    renderWeeklyReport(activeTasks);
}

function renderDashboardNotifications(activeTasks) {
    const pendingTasks = activeTasks.filter((task) => !task.completed && task.due);
    const overdueTasks = pendingTasks.filter((task) => daysLeft(task.due) < 0)
        .sort((a, b) => a.due.localeCompare(b.due));
    const upcomingTasks = pendingTasks.filter((task) => {
        const days = daysLeft(task.due);
        return days >= 0 && days <= 3;
    }).sort((a, b) => a.due.localeCompare(b.due));
    const container = document.getElementById("dashboardNotifications");

    if (!overdueTasks.length && !upcomingTasks.length) {
        container.innerHTML = '<p class="notification-clear">You’re all caught up. No overdue tasks or deadlines in the next three days.</p>';
        return;
    }

    const groups = [
        { title: "Overdue", tasks: overdueTasks, className: "is-overdue" },
        { title: "Due within 3 days", tasks: upcomingTasks, className: "is-upcoming" }
    ].filter((group) => group.tasks.length);

    container.innerHTML = groups.map(({ title, tasks: groupTasks, className }) => `
        <section class="notification-group ${className}" aria-label="${title}: ${groupTasks.length} tasks">
            <h3>${title}<span>${groupTasks.length}</span></h3>
            <ul>
                ${groupTasks.map((task) => {
                    const days = daysLeft(task.due);
                    const dueLabel = days < 0
                        ? `Overdue by ${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"}`
                        : days === 0
                            ? "Due today"
                            : `Due in ${days} ${days === 1 ? "day" : "days"}`;
                    return `<li><strong>${escapeHTML(task.name)}</strong><span>${dueLabel}</span></li>`;
                }).join("")}
            </ul>
        </section>`).join("");
}

function renderAlerts(activeTasks) {
    const urgent = activeTasks.filter((task) => {
        const days = daysLeft(task.due);
        return !task.completed && days !== null && days > 1 && days <= 3;
    });
    document.getElementById("alerts").innerHTML = urgent.map((task) => {
        const days = daysLeft(task.due);
        const message = days < 0
            ? "is overdue!"
            : days === 0
                ? "is due today!"
                : `is due in ${days} days!`;
        return `<div class="alert" role="status">⚠️ <strong>${escapeHTML(task.name)}</strong> ${message}</div>`;
    }).join("");
}

function renderDeadlineOverview(activeTasks) {
    const categories = [
        {
            countId: "dueTodayCount",
            listId: "dueTodayTasks",
            tasks: activeTasks.filter((task) => !task.completed && daysLeft(task.due) === 0),
            empty: "Nothing due today."
        },
        {
            countId: "dueTomorrowCount",
            listId: "dueTomorrowTasks",
            tasks: activeTasks.filter((task) => !task.completed && daysLeft(task.due) === 1),
            empty: "Nothing due tomorrow."
        },
        {
            countId: "overdueCount",
            listId: "overdueTasks",
            tasks: activeTasks.filter((task) => !task.completed && daysLeft(task.due) !== null && daysLeft(task.due) < 0),
            empty: "Nothing overdue."
        }
    ];

    categories.forEach(({ countId, listId, tasks: categoryTasks, empty }) => {
        document.getElementById(countId).textContent = categoryTasks.length;
        document.getElementById(listId).innerHTML = categoryTasks.length
            ? categoryTasks.map((task) => `<p>${escapeHTML(task.name)}</p>`).join("")
            : `<p class="deadline-empty">${empty}</p>`;
    });
}

function renderWeeklyReport(activeTasks = tasks.filter((task) => !task.deleted)) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const monday = new Date(today);
    const dayOfWeek = monday.getDay();
    monday.setDate(monday.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
    const nextMonday = new Date(monday);
    nextMonday.setDate(monday.getDate() + 7);

    // Task_Data has no completion timestamp, so use PocketBase's updated timestamp
    // for records currently marked complete and disclose that basis in the report.
    const completedThisWeek = activeTasks.filter((task) => {
        if (!task.completed || !task.updated) return false;
        const updatedAt = new Date(task.updated);
        return !Number.isNaN(updatedAt.getTime()) && updatedAt >= monday && updatedAt < nextMonday;
    });
    const pending = activeTasks.filter((task) => !task.completed);
    const overdue = pending.filter((task) => {
        const remaining = daysLeft(task.due);
        return remaining !== null && remaining < 0;
    });
    const completionRate = activeTasks.length
        ? Math.min(100, Math.round((completedThisWeek.length / activeTasks.length) * 100))
        : 0;

    document.getElementById("weeklyCompleted").textContent = completedThisWeek.length;
    document.getElementById("weeklyPending").textContent = pending.length;
    document.getElementById("weeklyOverdue").textContent = overdue.length;
    document.getElementById("weeklyRate").textContent = `${completionRate}%`;
    document.getElementById("weeklyRange").textContent = `Week of ${monday.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · Completed count uses each record's last updated date.`;

    const dailyCounts = Array(7).fill(0);
    completedThisWeek.forEach((task) => {
        const weekday = new Date(task.updated).getDay();
        dailyCounts[(weekday + 6) % 7] += 1;
    });
    const maxCount = Math.max(...dailyCounts, 1);
    const dayLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    document.getElementById("weeklyChart").innerHTML = dayLabels.map((label, index) => {
        const barHeight = dailyCounts[index] ? Math.max(8, (dailyCounts[index] / maxCount) * 100) : 4;
        return `<div class="chart-column" aria-label="${label}: ${dailyCounts[index]} completed">
            <span>${dailyCounts[index]}</span>
            <div class="chart-track"><div class="chart-bar" style="height:${barHeight}%"></div></div>
            <p>${label}</p>
        </div>`;
    }).join("");
}

document.addEventListener("click", (event) => {
    const actionButton = event.target.closest("[data-action]");
    if (!actionButton) return;
    const { action, id } = actionButton.dataset;
    if (action === "edit") openTaskForm(id);
    if (action === "complete") completeTask(id);
    if (action === "delete") deleteTask(id);
});

document.addEventListener("change", async (event) => {
    const checkbox = event.target.closest("[data-step-task-id]");
    if (!checkbox) return;

    const taskId = checkbox.dataset.stepTaskId;
    const stepIndex = Number(checkbox.dataset.stepIndex);
    const task = tasks.find((item) => item.id === taskId);
    if (!task || !Number.isInteger(stepIndex) || !task.steps[stepIndex]) return;

    const previousSteps = task.steps.map((step) => ({ ...step }));
    const previousProgress = task.progress;
    const previousCompleted = task.completed;
    const previousStatus = task.status;
    const updatedSteps = task.steps.map((step, index) => ({
        ...step,
        completed: index === stepIndex ? checkbox.checked : step.completed
    }));
    const updatedProgress = progressFromSteps(updatedSteps);
    task.steps = updatedSteps;
    task.progress = updatedProgress;
    task.completed = updatedProgress >= 100;
    task.status = task.completed ? "Completed" : updatedProgress > 0 ? "In-progress" : "Not started";
    renderTasks();
    document.querySelectorAll("[data-step-task-id]").forEach((input) => {
        if (input.dataset.stepTaskId !== taskId) return;
        input.disabled = true;
    });

    try {
        await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`, {
            method: "PATCH",
            body: JSON.stringify({
                Steps: JSON.stringify(updatedSteps),
                Progress: updatedProgress
            })
        });
        await loadTasks();
        showMessage("Step progress saved.");
    } catch (error) {
        task.steps = previousSteps;
        task.progress = previousProgress;
        task.completed = previousCompleted;
        task.status = previousStatus;
        renderTasks();
        showMessage(error.message || "Could not save this step.", true);
    }
});

document.getElementById("searchInput").addEventListener("input", (event) => {
    searchTerm = event.target.value.trim();
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
        loadTasks().catch((error) => showMessage(error.message || "Search failed.", true));
    }, 250);
});

async function logout() {
    try {
        await apiRequest("/api/auth/logout", { method: "POST" });
    } catch {
        // Clear this browser's route even if the API is offline.
    }
    window.location.replace("main.html");
}

async function startDashboard() {
    try {
        currentUser = await apiRequest("/api/auth/me");
        document.getElementById("welcomeMessage").textContent = currentUser.username
            ? `Welcome, ${currentUser.username}. Make today count. One task at a time.`
            : "Make today count. One task at a time.";
        await loadTasks();
    } catch (error) {
        if (error.message !== "Your session has ended. Please sign in again.") {
            showMessage(error.message || "Could not load your dashboard.", true);
        }
    }
}

startDashboard();
