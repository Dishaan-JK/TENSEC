(() => {
    "use strict";

    const API_BASE_URL = "http://127.0.0.1:8000";
    const form = document.getElementById("authForm");
    const usernameInput = document.getElementById("username");
    const passwordInput = document.getElementById("password");
    const submitButton = document.getElementById("submitButton");
    const modeSwitch = document.getElementById("modeSwitch");
    const errorMessage = document.getElementById("errorMessage");
    let mode = "login";
    let busy = false;

    function renderMode() {
        const registering = mode === "register";
        document.getElementById("authHeading").textContent = registering
            ? "Create your account."
            : "Welcome back.";
        document.getElementById("authDescription").textContent = registering
            ? "Create an account to keep your tasks together."
            : "Sign in to pick up where you left off.";
        document.getElementById("switchPrompt").textContent = registering
            ? "Already have an account?"
            : "New to Taskly?";
        modeSwitch.textContent = registering ? "Sign in" : "Create an account";
        passwordInput.autocomplete = registering ? "new-password" : "current-password";
        passwordInput.placeholder = registering ? "Create a password" : "Enter your password";
        submitButton.textContent = busy
            ? "PLEASE WAIT…"
            : registering ? "CREATE ACCOUNT →" : "SIGN IN →";
    }

    function setBusy(value) {
        busy = value;
        submitButton.disabled = value;
        modeSwitch.disabled = value;
        usernameInput.disabled = value;
        passwordInput.disabled = value;
        renderMode();
    }

    async function readPayload(response) {
        const contentType = response.headers.get("content-type") || "";
        return contentType.includes("application/json") ? response.json() : {};
    }

    modeSwitch.addEventListener("click", () => {
        if (busy) return;
        mode = mode === "login" ? "register" : "login";
        form.reset();
        errorMessage.textContent = "";
        renderMode();
        usernameInput.focus();
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy || !form.reportValidity()) return;

        errorMessage.textContent = "";
        setBusy(true);

        try {
            const response = await fetch(`${API_BASE_URL}/api/auth/${mode}`, {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    username: usernameInput.value.trim(),
                    password: passwordInput.value,
                }),
            });
            const payload = await readPayload(response);

            if (!response.ok) {
                if (response.status === 401) {
                    throw new Error("That username and password combination wasn’t recognized.");
                }
                if (mode === "register" && response.status === 400) {
                    throw new Error("Couldn’t create the account. Check the username or try another one.");
                }
                throw new Error(payload.detail || "Unable to sign in. Please try again.");
            }

            const sessionCheck = await fetch(`${API_BASE_URL}/api/auth/me`, {
                credentials: "include",
            });
            if (!sessionCheck.ok) {
                throw new Error("The account was accepted, but the session could not be confirmed.");
            }

            window.location.replace("dashboard.html");
        } catch (error) {
            errorMessage.textContent = error instanceof TypeError
                ? "Can’t reach the Taskly API. Check that PocketBase and the Python API are running."
                : error.message || "Something went wrong. Please try again.";
        } finally {
            setBusy(false);
        }
    });

    renderMode();

    fetch(`${API_BASE_URL}/api/auth/me`, { credentials: "include" })
        .then((response) => {
            if (response.ok) window.location.replace("dashboard.html");
        })
        .catch(() => {
            // The login form stays available while the API is offline.
        });
})();
