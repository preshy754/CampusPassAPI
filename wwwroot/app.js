// ==========================================
// localStorage Keys & Safe Storage Helpers
// ==========================================
const USERS_KEY = "campusUsers";
const SESSION_KEY = "currentUser";
const EVENTS_KEY = "campusEvents";
const PASSES_KEY = "campusPasses";

function compressImageFile(file, maxWidth = 800, quality = 0.75) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const scale = Math.min(1, maxWidth / img.width);
                const canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);

                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL("image/jpeg", quality));
            };
            img.onerror = reject;
            img.src = e.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

async function syncStateFromServer() {
    try {
        const res = await fetch("/api/state");
        if (!res.ok) return;
        const data = await res.json();

        if (Array.isArray(data.events) && data.events.length > 0) {
            const localEvents = typeof loadEvents === "function" ? loadEvents() : [];
            const mergedMap = new Map();

            for (const ev of localEvents) mergedMap.set(ev.id, ev);
            for (const ev of data.events) mergedMap.set(ev.id, ev);

            const merged = Array.from(mergedMap.values());
            if (typeof saveEvents === "function") {
                saveEvents(merged);
            }
        }
    } catch (err) {
        console.warn("Could not sync with server yet:", err);
    }
}

async function postEventToServer(eventObj) {
    try {
        const res = await fetch("/api/events", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(eventObj),
        });
        if (!res.ok) return null;
        return await res.json();
    } catch (err) {
        console.warn("Failed to post event to server:", err);
        return null;
    }
}

// Safely reads an array from localStorage so corrupted JSON never crashes the app
function readStorageArray(key) {
    try {
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

// Serializes and writes any value to localStorage
function writeStorage(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
}

// Escapes special HTML characters before inserting dynamic text or attributes into markup
function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function loadUsers() {
    return readStorageArray(USERS_KEY);
}

function saveUsers(users) {
    writeStorage(USERS_KEY, users);
}

// Reads the currently logged-in user session, or null if logged out
function getSession() {
    try {
        const raw = localStorage.getItem(SESSION_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

// Saves or clears the active user session
function setSession(user) {
    if (user) {
        writeStorage(SESSION_KEY, user);
    } else {
        localStorage.removeItem(SESSION_KEY);
    }
}

function loadEvents() {
    return readStorageArray(EVENTS_KEY);
}

function saveEvents(events) {
    writeStorage(EVENTS_KEY, events);
}

function loadPasses() {
    return readStorageArray(PASSES_KEY);
}

function savePasses(passes) {
    writeStorage(PASSES_KEY, passes);
}

// Formats ISO/datetime-local strings into a readable local date and time
function formatEventDate(dateValue) {
    const parsed = new Date(dateValue);
    if (Number.isNaN(parsed.getTime())) {
        return escapeHtml(dateValue);
    }
    return escapeHtml(
        parsed.toLocaleString([], {
            dateStyle: "medium",
            timeStyle: "short"
        })
    );
}

// ==========================================
// DOM References & Scanner State
// ==========================================
const authSection = document.getElementById("auth-section");
const sessionSection = document.getElementById("session-section");
const sessionInfo = document.getElementById("session-info");
const statusMessage = document.getElementById("status-message");
const roleDashboard = document.getElementById("role-dashboard");

const showLoginBtn = document.getElementById("show-login-btn");
const showSignupBtn = document.getElementById("show-signup-btn");
const loginForm = document.getElementById("login-form");
const signupForm = document.getElementById("signup-form");
const logoutBtn = document.getElementById("logout-btn");

let qrScannerInstance = null;
let isScannerRunning = false;

// Safely stops and clears any active camera scanner session
async function stopQrScanner() {
    if (!qrScannerInstance) {
        isScannerRunning = false;
        return;
    }

    try {
        if (isScannerRunning) {
            await qrScannerInstance.stop();
        }
        await qrScannerInstance.clear();
    } catch {
        // Ignore cleanup errors if camera was already stopped or denied
    } finally {
        isScannerRunning = false;
        qrScannerInstance = null;
        const scannerBox = document.getElementById("qr-scanner-box");
        if (scannerBox) {
            scannerBox.innerHTML = "";
        }
        const toggleBtn = document.getElementById("toggle-scanner-btn");
        if (toggleBtn) {
            toggleBtn.textContent = "Scan QR Code";
        }
    }
}

// Starts live camera scanning into #qr-scanner-box and fills #verify-pass-input on match
async function startQrScanner() {
    const verifyResult = document.getElementById("verify-result");
    const scannerBox = document.getElementById("qr-scanner-box");
    const toggleBtn = document.getElementById("toggle-scanner-btn");

    if (!scannerBox) {
        return;
    }

    if (typeof Html5Qrcode === "undefined") {
        if (verifyResult) {
            verifyResult.textContent = "Camera scanner library failed to load. Enter the pass code manually.";
        }
        return;
    }

    await stopQrScanner();

    try {
        qrScannerInstance = new Html5Qrcode("qr-scanner-box");
        await qrScannerInstance.start(
            { facingMode: "environment" },
            { fps: 10, qrbox: { width: 220, height: 220 } },
            async (decodedText) => {
                const inputEl = document.getElementById("verify-pass-input");
                const verifyFormEl = document.getElementById("verify-pass-form");
                if (inputEl) {
                    inputEl.value = decodedText;
                }
                await stopQrScanner();
                if (verifyFormEl) {
                    verifyFormEl.requestSubmit();
                }
            },
            () => {
                // Per-frame scan misses are normal while searching for a QR code
            }
        );

        isScannerRunning = true;
        if (toggleBtn) {
            toggleBtn.textContent = "Stop Camera";
        }
    } catch {
        isScannerRunning = false;
        qrScannerInstance = null;
        if (verifyResult) {
            verifyResult.textContent =
                "Unable to access camera. Allow camera permission or paste/type the pass code manually.";
        }
    }
}

// ==========================================
// Authentication & Session Listeners
// ==========================================

// Switch to the login form
showLoginBtn.addEventListener("click", () => {
    signupForm.hidden = true;
    loginForm.hidden = false;
    statusMessage.textContent = "";
});

// Switch to the sign-up form
showSignupBtn.addEventListener("click", () => {
    loginForm.hidden = true;
    signupForm.hidden = false;
    statusMessage.textContent = "";
});

// Register a new student or organizer account
signupForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const fullName = document.getElementById("signup-name").value.trim();
    const matric = document.getElementById("signup-matric").value.trim().toUpperCase();
    const email = document.getElementById("signup-email").value.trim().toLowerCase();
    const password = document.getElementById("signup-password").value;
    const role = document.getElementById("signup-role").value;

    if (password.length < 6) {
        statusMessage.textContent = "Password must be at least 6 characters.";
        return;
    }

    const users = loadUsers();
    const alreadyExists = users.some(
        (u) => u.email === email || String(u.matric || "").toUpperCase() === matric
    );

    if (alreadyExists) {
        statusMessage.textContent = "An account with this email or matric number already exists.";
        return;
    }

    const newUser = {
        id: "USR-" + Date.now(),
        fullName,
        matric,
        email,
        password,
        role
    };

    users.push(newUser);
    saveUsers(users);
    setSession(newUser);
    signupForm.reset();
    renderSession();
});

// Authenticate an existing user by email or matric number + password
loginForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const identifier = document.getElementById("login-identifier").value.trim().toLowerCase();
    const password = document.getElementById("login-password").value;

    const users = loadUsers();
    const matchedUser = users.find(
        (u) =>
            (String(u.email || "").toLowerCase() === identifier ||
                String(u.matric || "").toLowerCase() === identifier) &&
            u.password === password
    );

    if (!matchedUser) {
        statusMessage.textContent = "Invalid email/matric number or password.";
        return;
    }

    setSession(matchedUser);
    loginForm.reset();
    renderSession();
});

// Log out, release any active camera, and return to the auth screen
logoutBtn.addEventListener("click", async () => {
    await stopQrScanner();
    setSession(null);
    renderSession();
    statusMessage.textContent = "You have been logged out.";
});

// ==========================================
// Role Dashboard Rendering
// ==========================================
async function renderRoleDashboard(session) {
    await stopQrScanner();

    if (!session) {
        roleDashboard.innerHTML = "";
        return;
    }

    if (session.role === "organizer") {
        const events = loadEvents();
        const passes = loadPasses();
        const myEvents = events.filter((ev) => ev.organizerId === session.id);

        roleDashboard.innerHTML = `
      <h2>Organizer Workspace</h2>
      <p>Create campus events and verify attendee QR passes.</p>

      <form id="create-event-form">
        <h3>Create New Event</h3>
        <label>
          Event Title
          <input type="text" id="event-title" required />
        </label>
        <label>
          Venue / Hall
          <input type="text" id="event-venue" required />
        </label>
        <label>
          Date & Time
          <input type="datetime-local" id="event-date" required />
        </label>
        <label>
          Capacity
          <input type="number" id="event-capacity" min="1" value="100" required />
        </label>
        <label>
          Event Flyer / Banner (Optional)
          <input type="file" id="event-image" accept="image/*" />
        </label>
        <div id="event-image-preview" class="image-preview hidden"></div>
        <button type="submit">Publish Event</button>
      </form>

      <h3>My Published Events</h3>
      <ul id="organizer-events-list">
        ${myEvents.length === 0
                ? "<li>No events published yet.</li>"
                : myEvents
                    .map((ev) => {
                        const eventPasses = passes.filter((p) => p.eventId === ev.id);
                        const checkedInPasses = eventPasses.filter((p) => p.checkedIn);
                        const attendeesText = checkedInPasses
                            .map((p) => `${escapeHtml(p.studentName)} (${escapeHtml(p.matric)})`)
                            .join(", ");

                        return `
                    <li>
                      ${ev.imageUrl
                                ? `<div><img class="event-banner" src="${escapeHtml(ev.imageUrl)}" alt="${escapeHtml(ev.title)}" /></div>`
                                : ""
                            }
                      <strong>${escapeHtml(ev.title)}</strong> — ${escapeHtml(ev.venue)} (${formatEventDate(ev.date)})
                      | Claimed: ${eventPasses.length}/${Number(ev.capacity) || 0}
                      | Checked In: ${checkedInPasses.length}
                      ${checkedInPasses.length > 0
                                ? `<div>Checked-in attendees: ${attendeesText}</div>`
                                : ""
                            }
                    </li>
                  `;
                    })
                    .join("")
            }
      </ul>

      <h3>Verify Attendee Pass</h3>
      <form id="verify-pass-form">
        <label>
          Select Event
          <select id="verify-event-select" required>
            ${myEvents.length === 0
                ? `<option value="">No events available</option>`
                : myEvents
                    .map(
                        (ev) =>
                            `<option value="${escapeHtml(ev.id)}">${escapeHtml(ev.title)}</option>`
                    )
                    .join("")
            }
          </select>
        </label>
        <label>
          Pass Code or QR Payload
          <input type="text" id="verify-pass-input" placeholder="e.g. PASS-1234-MATRIC or JSON" required />
        </label>
        <button type="button" id="toggle-scanner-btn" class="secondary-btn">Scan QR Code</button>
        <div id="qr-scanner-box"></div>
        <button type="submit">Verify & Check In</button>
      </form>
      <div id="verify-result"></div>
    `;
    } else {
        // Student view: available events & claimed QR passes
        const events = loadEvents();
        const passes = loadPasses();
        const myPasses = passes.filter((p) => p.studentId === session.id);

        roleDashboard.innerHTML = `
      <h2>Student Pass Hub</h2>
      <p>Browse upcoming campus events and claim your QR pass.</p>

      <h3>Available Events</h3>
      <ul id="student-events-list">
        ${events.length === 0
                ? "<li>No campus events available yet.</li>"
                : events
                    .map((ev) => {
                        const capacity = Number(ev.capacity) || 0;
                        const eventPasses = passes.filter((p) => p.eventId === ev.id);
                        const existingPass = eventPasses.find((p) => p.studentId === session.id);
                        const remaining = Math.max(0, capacity - eventPasses.length);

                        return `
                    <li>
                      ${ev.imageUrl
                                ? `<div><img class="event-banner" src="${escapeHtml(ev.imageUrl)}" alt="${escapeHtml(ev.title)}" /></div>`
                                : ""
                            }
                      <strong>${escapeHtml(ev.title)}</strong> — ${escapeHtml(ev.venue)} (${formatEventDate(ev.date)})
                      | Spots left: ${remaining}/${capacity}
                      ${existingPass
                                ? `<span>— Pass Claimed (Code: <code>${escapeHtml(existingPass.passCode)}</code>)</span>`
                                : remaining > 0
                                    ? `<button type="button" class="claim-pass-btn" data-event-id="${escapeHtml(ev.id)}">Get Pass</button>`
                                    : `<span>— Full</span>`
                            }
                    </li>
                  `;
                    })
                    .join("")
            }
      </ul>

      <h3>My Passes (${myPasses.length})</h3>
      <ul id="student-passes-list">
        ${myPasses.length === 0
                ? "<li>You have not claimed any passes yet.</li>"
                : myPasses
                    .map(
                        (p) => `
                    <li>
                      <strong>${escapeHtml(p.eventTitle)}</strong> — Pass ID: <code>${escapeHtml(p.passCode)}</code>
                      <button type="button" class="copy-code-btn" data-code="${escapeHtml(p.passCode)}">Copy</button>
                      | Status: <span class="badge ${p.checkedIn ? "badge-checked" : "badge-active"}">${p.checkedIn ? "Checked In" : "Active / Unused"}</span>
                      <div class="qr-box" data-qr="${escapeHtml(p.qrPayload)}"></div>
                    </li>
                  `
                    )
                    .join("")
            }
      </ul>
    `;

        // Clear previous QR markup and generate a fresh QR code for each pass
        document.querySelectorAll(".qr-box").forEach((box) => {
            box.innerHTML = "";
            if (typeof QRCode !== "undefined") {
                new QRCode(box, {
                    text: box.dataset.qr,
                    width: 128,
                    height: 128
                });
            }
        });
    }
}

// ==========================================
// Image Input Preview
// ==========================================
roleDashboard.addEventListener("change", async (event) => {
    if (event.target && event.target.id === "event-image") {
        const preview = document.getElementById("event-image-preview");
        const file = event.target.files?.[0];
        if (!preview) return;

        if (!file) {
            preview.innerHTML = "";
            preview.classList.add("hidden");
            return;
        }

        const compressed = await compressImageFile(file);
        preview.innerHTML = `<img src="${compressed}" alt="Event flyer preview" />`;
        preview.classList.remove("hidden");
    }
});

// ==========================================
// Event Creation & Pass Verification Forms
// ==========================================
roleDashboard.addEventListener("submit", async (event) => {
    // Handle publishing a new event as an organizer
    if (event.target.id === "create-event-form") {
        event.preventDefault();
        const session = getSession();
        if (!session || session.role !== "organizer") {
            return;
        }

        const title = document.getElementById("event-title").value.trim();
        const venue = document.getElementById("event-venue").value.trim();
        const date = document.getElementById("event-date").value;
        const capacity = Number(document.getElementById("event-capacity").value);

        if (!title || !venue || !date || !Number.isFinite(capacity) || capacity < 1) {
            statusMessage.textContent = "Please fill out all event fields with a valid capacity.";
            return;
        }

        // Allow dates starting from 1 minute ago so forms filled near the current minute still pass
        if (new Date(date).getTime() < Date.now() - 60000) {
            statusMessage.textContent = "Please choose a current or future date and time.";
            return;
        }

        const imageFile = document.getElementById("event-image")?.files?.[0];
        const imageUrl = imageFile ? await compressImageFile(imageFile) : "";

        const newEvent = {
            id: "EVT-" + Date.now(),
            organizerId: session.id,
            organizerName: session.fullName,
            title,
            venue,
            date,
            capacity,
            imageUrl
        };

        const savedServerEvent = await postEventToServer(newEvent);
        const finalEvent = savedServerEvent && savedServerEvent.id ? savedServerEvent : newEvent;

        const events = loadEvents();
        events.push(finalEvent);
        saveEvents(events);

        await renderRoleDashboard(session);
        statusMessage.textContent = `Event "${title}" published.`;
        return;
    }

    // Handle verifying a pass code or QR payload and marking check-in
    if (event.target.id === "verify-pass-form") {
        event.preventDefault();
        const session = getSession();
        const verifyResult = document.getElementById("verify-result");

        if (!session || session.role !== "organizer") {
            return;
        }

        const selectedEventId = document.getElementById("verify-event-select").value;
        const rawInput = document.getElementById("verify-pass-input").value.trim();

        if (!selectedEventId || !rawInput) {
            verifyResult.textContent = "Select an event and enter a pass code or QR payload.";
            return;
        }

        // Extract passCode from JSON QR payload if pasted, or treat rawInput as a plain passCode
        let parsedCode = rawInput;
        try {
            const parsed = JSON.parse(rawInput);
            if (parsed && parsed.passCode) {
                parsedCode = parsed.passCode;
                if (parsed.eventId && parsed.eventId !== selectedEventId) {
                    verifyResult.textContent = "Invalid: This QR pass belongs to a different event.";
                    return;
                }
            }
        } catch {
            // Plain passCode string entered directly
        }

        const passes = loadPasses();
        const passIndex = passes.findIndex(
            (p) =>
                p.eventId === selectedEventId &&
                (p.passCode === parsedCode || p.qrPayload === rawInput)
        );

        if (passIndex === -1) {
            verifyResult.textContent = "Invalid pass: No matching pass found for this event.";
            return;
        }

        const pass = passes[passIndex];
        if (pass.checkedIn) {
            verifyResult.textContent = `Already checked in: ${pass.studentName} (${pass.matric}) — Code: ${pass.passCode}`;
            return;
        }

        passes[passIndex] = {
            ...pass,
            checkedIn: true,
            checkedInAt: new Date().toISOString()
        };
        savePasses(passes);

        // Save message before re-rendering so #verify-result keeps the feedback after DOM refresh
        const msg = `Valid pass — Checked in ${pass.studentName} (${pass.matric}) for ${pass.eventTitle}.`;
        await renderRoleDashboard(session);
        document.getElementById("verify-result").textContent = msg;
        document.getElementById("verify-pass-input").value = "";
        return;
    }
});

// ==========================================
// Scanner Toggle & Student Pass Claiming
// ==========================================
roleDashboard.addEventListener("click", async (event) => {
    if (event.target.closest("#toggle-scanner-btn")) {
        if (isScannerRunning) {
            await stopQrScanner();
        } else {
            await startQrScanner();
        }
        return;
    }

    // Copy a student's pass code to the clipboard with feedback
    const copyBtn = event.target.closest(".copy-code-btn");
    if (copyBtn) {
        const code = copyBtn.dataset.code || "";
        if (code && navigator.clipboard) {
            navigator.clipboard.writeText(code).catch(() => { });
        }
        statusMessage.textContent = `Copied pass code: ${code}`;
        return;
    }

    const btn = event.target.closest(".claim-pass-btn");
    if (!btn) {
        return;
    }

    const session = getSession();
    if (!session || session.role !== "student") {
        return;
    }

    const eventId = btn.dataset.eventId;
    const events = loadEvents();
    const targetEvent = events.find((ev) => ev.id === eventId);
    if (!targetEvent) {
        return;
    }

    const capacity = Number(targetEvent.capacity) || 0;
    const passes = loadPasses();

    // Prevent duplicate passes for the same student and event
    const alreadyClaimed = passes.some(
        (p) => p.eventId === eventId && p.studentId === session.id
    );
    if (alreadyClaimed) {
        statusMessage.textContent = "You already have a pass for this event.";
        return;
    }

    // Enforce event capacity limit
    const eventPassCount = passes.filter((p) => p.eventId === eventId).length;
    if (eventPassCount >= capacity) {
        statusMessage.textContent = "This event has reached full capacity.";
        return;
    }

    const passCode = `PASS-${String(targetEvent.id).slice(-4)}-${session.matric}`;
    const qrPayload = JSON.stringify({
        passCode,
        eventId: targetEvent.id,
        eventTitle: targetEvent.title,
        studentId: session.id,
        matric: session.matric
    });

    passes.push({
        id: "PRS-" + Date.now(),
        passCode,
        qrPayload,
        eventId: targetEvent.id,
        eventTitle: targetEvent.title,
        studentId: session.id,
        studentName: session.fullName,
        matric: session.matric,
        claimedAt: new Date().toISOString()
    });

    savePasses(passes);
    await renderRoleDashboard(session);
    statusMessage.textContent = `Pass claimed for "${targetEvent.title}".`;
});

// ==========================================
// Initial App Entrypoint
// ==========================================
async function renderSession() {
    await syncStateFromServer();
    const session = getSession();

    if (session) {
        authSection.hidden = true;
        sessionSection.hidden = false;
        sessionInfo.textContent = `Logged in as ${session.fullName} (${session.matric}) - Role: ${session.role}`;
        statusMessage.textContent = "";
        await renderRoleDashboard(session);
    } else {
        authSection.hidden = false;
        sessionSection.hidden = true;
        sessionInfo.textContent = "";
        await renderRoleDashboard(null);
    }
}

renderSession();