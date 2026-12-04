// ==========================================
// Server State & Session Helpers (No localStorage)
// ==========================================
const SESSION_KEY = "activeCampusSession";
let serverEvents = [];
let serverPasses = [];
let serverPosts = [];

function getSession() {
    try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

function setSession(user) {
    if (user) {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(user));
    } else {
        sessionStorage.removeItem(SESSION_KEY);
    }
}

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

async function fetchServerState() {
    const res = await fetch("/api/state");
    if (!res.ok) throw new Error("Failed to load server state.");
    const data = await res.json();
    serverEvents = Array.isArray(data.events) ? data.events : [];
    serverPasses = Array.isArray(data.passes) ? data.passes : [];
    serverPosts = Array.isArray(data.posts) ? data.posts : [];
}

function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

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
        // Ignore cleanup errors
    } finally {
        isScannerRunning = false;
        qrScannerInstance = null;
        const scannerBox = document.getElementById("qr-scanner-box");
        if (scannerBox) scannerBox.innerHTML = "";
        const toggleBtn = document.getElementById("toggle-scanner-btn");
        if (toggleBtn) toggleBtn.textContent = "Scan QR Code";
    }
}

async function startQrScanner() {
    const verifyResult = document.getElementById("verify-result");
    const scannerBox = document.getElementById("qr-scanner-box");
    const toggleBtn = document.getElementById("toggle-scanner-btn");

    if (!scannerBox) return;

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
            {
                fps: 15,
                qrbox: (viewfinderWidth, viewfinderHeight) => {
                    const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
                    const size = Math.max(180, Math.floor(minEdge * 0.72));
                    return { width: size, height: size };
                }
            },
            async (decodedText) => {
                const inputEl = document.getElementById("verify-pass-input");
                const verifyFormEl = document.getElementById("verify-pass-form");
                if (inputEl) inputEl.value = decodedText;
                await stopQrScanner();
                if (verifyFormEl) verifyFormEl.requestSubmit();
            },
            () => { }
        );

        isScannerRunning = true;
        if (toggleBtn) toggleBtn.textContent = "Stop Camera";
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
// Shared Event Highlights & Comments Feed HTML
// ==========================================
function renderEventFeedSection(session, myEvents) {
    const canPost = session.role === "organizer" && myEvents.length > 0;

    return `
      <section class="event-feed-section">
        <h3>Event Highlights & Community Feed</h3>
        <p class="feed-subtitle">See how campus events turned out and share your thoughts.</p>

        ${canPost
            ? `
          <form id="create-feed-post-form" class="feed-composer">
            <label>
              Select Event to Recap
              <select id="feed-event-select" required>
                ${myEvents
                .map(
                    (ev) =>
                        `<option value="${escapeHtml(ev.id)}">${escapeHtml(ev.title)}</option>`
                )
                .join("")}
              </select>
            </label>
            <label>
              How did the event go?
              <textarea id="feed-caption" rows="3" placeholder="Share turnout, highlights, winners, or a shoutout..." required></textarea>
            </label>
            <label>
              Highlight Photo (Optional)
              <input type="file" id="feed-image" accept="image/*" />
            </label>
            <div id="feed-image-preview" class="image-preview hidden"></div>
            <button type="submit">Post Recap</button>
          </form>
        `
            : ""
        }

        <ul id="event-feed-list" class="feed-list">
          ${serverPosts.length === 0
            ? "<li>No event recaps posted yet.</li>"
            : serverPosts
                .map((post) => {
                    const comments = Array.isArray(post.comments) ? post.comments : [];
                    const isOwner = post.authorId === session.id;

                    return `
                  <li class="feed-post-card">
                    <div class="feed-post-header">
                      <div>
                        <span class="feed-event-tag">${escapeHtml(post.eventTitle)}</span>
                        <div class="feed-meta">
                          Posted by <strong>${escapeHtml(post.authorName)}</strong> · ${formatEventDate(post.createdAt)}
                        </div>
                      </div>
                      ${isOwner
                            ? `<button type="button" class="delete-post-btn secondary-btn" data-post-id="${escapeHtml(post.id)}">Delete</button>`
                            : ""
                        }
                    </div>

                    ${post.caption
                            ? `<p class="feed-caption">${escapeHtml(post.caption)}</p>`
                            : ""
                        }

                    ${post.imageUrl
                            ? `<div><img class="event-banner" src="${escapeHtml(post.imageUrl)}" alt="${escapeHtml(post.eventTitle)} highlight" /></div>`
                            : ""
                        }

                    <div class="feed-comments-box">
                      <h4>Comments (${comments.length})</h4>
                      <ul class="feed-comments-list">
                        ${comments.length === 0
                            ? `<li class="feed-no-comments">No comments yet. Be the first to comment!</li>`
                            : comments
                                .map(
                                    (c) => `
                                <li class="feed-comment-item">
                                  <strong>${escapeHtml(c.authorName)}</strong>
                                  ${c.matric ? `<span class="feed-comment-matric">(${escapeHtml(c.matric)})</span>` : ""}
                                  <span class="feed-comment-time">· ${formatEventDate(c.createdAt)}</span>
                                  <div class="feed-comment-text">${escapeHtml(c.text)}</div>
                                </li>
                              `
                                )
                                .join("")
                        }
                      </ul>

                      <form class="feed-comment-form" data-post-id="${escapeHtml(post.id)}">
                        <input
                          type="text"
                          class="feed-comment-input"
                          placeholder="Write a comment about this event..."
                          required
                        />
                        <button type="submit">Comment</button>
                      </form>
                    </div>
                  </li>
                `;
                })
                .join("")
        }
        </ul>
      </section>
    `;
}

// ==========================================
// Authentication & Session Listeners (Server-Backed)
// ==========================================
showLoginBtn.addEventListener("click", () => {
    signupForm.hidden = true;
    loginForm.hidden = false;
    statusMessage.textContent = "";
});

showSignupBtn.addEventListener("click", () => {
    loginForm.hidden = true;
    signupForm.hidden = false;
    statusMessage.textContent = "";
});

signupForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const fullName = document.getElementById("signup-name").value.trim();
    const matric = document.getElementById("signup-matric").value.trim().toUpperCase();
    const email = document.getElementById("signup-email").value.trim().toLowerCase();
    const password = document.getElementById("signup-password").value;
    const role = document.getElementById("signup-role").value;

    const res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName, matric, email, password, role })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        statusMessage.textContent = data.message || "Sign up failed.";
        return;
    }

    setSession(data);
    signupForm.reset();
    await renderSession();
});

loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const identifier = document.getElementById("login-identifier").value.trim();
    const password = document.getElementById("login-password").value;

    const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password })
    });

    if (!res.ok) {
        statusMessage.textContent = "Invalid email/matric number or password.";
        return;
    }

    const user = await res.json();
    setSession(user);
    loginForm.reset();
    await renderSession();
});

logoutBtn.addEventListener("click", async () => {
    await stopQrScanner();
    setSession(null);
    await renderSession();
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

    await fetchServerState();

    if (session.role === "organizer") {
        const myEvents = serverEvents.filter((ev) => ev.organizerId === session.id);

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
                        const eventPasses = serverPasses.filter((p) => p.eventId === ev.id);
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
                      <div class="event-actions">
                        <button type="button" class="edit-event-btn secondary-btn" data-event-id="${escapeHtml(ev.id)}">Edit</button>
                        <button type="button" class="delete-event-btn secondary-btn" data-event-id="${escapeHtml(ev.id)}">Delete</button>
                      </div>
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

      ${renderEventFeedSection(session, myEvents)}
    `;
    } else {
        const myPasses = serverPasses.filter((p) => p.studentId === session.id);

        roleDashboard.innerHTML = `
      <h2>Student Pass Hub</h2>
      <p>Browse upcoming campus events and claim your QR pass.</p>

      <h3>Available Events</h3>
      <ul id="student-events-list">
        ${serverEvents.length === 0
                ? "<li>No campus events available yet.</li>"
                : serverEvents
                    .map((ev) => {
                        const capacity = Number(ev.capacity) || 0;
                        const eventPasses = serverPasses.filter((p) => p.eventId === ev.id);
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

      ${renderEventFeedSection(session, [])}
    `;

        document.querySelectorAll(".qr-box").forEach((box) => {
            box.innerHTML = "";
            if (typeof QRCode !== "undefined") {
                new QRCode(box, {
                    text: box.dataset.qr,
                    width: 180,
                    height: 180,
                    colorDark: "#000000",
                    colorLight: "#ffffff",
                    correctLevel: QRCode.CorrectLevel.M
                });
            }
        });
    }
}

// ==========================================
// Image Input Previews (Event Flyer & Feed Photo)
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
        return;
    }

    if (event.target && event.target.id === "feed-image") {
        const preview = document.getElementById("feed-image-preview");
        const file = event.target.files?.[0];
        if (!preview) return;

        if (!file) {
            preview.innerHTML = "";
            preview.classList.add("hidden");
            return;
        }

        const compressed = await compressImageFile(file);
        preview.innerHTML = `<img src="${compressed}" alt="Recap photo preview" />`;
        preview.classList.remove("hidden");
    }
});

// ==========================================
// Forms: Create Event, Verify Pass, Post Recap, Comment
// ==========================================
roleDashboard.addEventListener("submit", async (event) => {
    if (event.target.id === "create-event-form") {
        event.preventDefault();
        const session = getSession();
        if (!session || session.role !== "organizer") return;

        const title = document.getElementById("event-title").value.trim();
        const venue = document.getElementById("event-venue").value.trim();
        const date = document.getElementById("event-date").value;
        const capacity = Number(document.getElementById("event-capacity").value);

        if (!title || !venue || !date || !Number.isFinite(capacity) || capacity < 1) {
            statusMessage.textContent = "Please fill out all event fields with a valid capacity.";
            return;
        }

        if (new Date(date).getTime() < Date.now() - 60000) {
            statusMessage.textContent = "Please choose a current or future date and time.";
            return;
        }

        const imageFile = document.getElementById("event-image")?.files?.[0];
        const imageUrl = imageFile ? await compressImageFile(imageFile) : "";

        const res = await fetch("/api/events", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                organizerId: session.id,
                organizerName: session.fullName,
                title,
                venue,
                date,
                capacity,
                imageUrl
            })
        });

        if (!res.ok) {
            statusMessage.textContent = "Failed to publish event to server.";
            return;
        }

        await renderRoleDashboard(session);
        statusMessage.textContent = `Event "${title}" published to server.`;
        return;
    }

    if (event.target.id === "verify-pass-form") {
        event.preventDefault();
        const session = getSession();
        const verifyResult = document.getElementById("verify-result");
        if (!session || session.role !== "organizer") return;

        const eventId = document.getElementById("verify-event-select").value;
        const rawInput = document.getElementById("verify-pass-input").value.trim();

        if (!eventId || !rawInput) {
            verifyResult.textContent = "Select an event and enter a pass code or QR payload.";
            return;
        }

        const res = await fetch("/api/passes/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ eventId, rawInput })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            verifyResult.textContent = data.message || "Invalid pass.";
            return;
        }

        const msg = data.message || "Pass checked in.";
        await renderRoleDashboard(session);
        document.getElementById("verify-result").textContent = msg;
        document.getElementById("verify-pass-input").value = "";
        return;
    }

    if (event.target.id === "create-feed-post-form") {
        event.preventDefault();
        const session = getSession();
        if (!session) return;

        const eventId = document.getElementById("feed-event-select").value;
        const caption = document.getElementById("feed-caption").value.trim();
        const imageFile = document.getElementById("feed-image")?.files?.[0];
        const imageUrl = imageFile ? await compressImageFile(imageFile) : "";

        if (!eventId || (!caption && !imageUrl)) {
            statusMessage.textContent = "Select an event and write a recap or upload a photo.";
            return;
        }

        const res = await fetch("/api/feed", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                eventId,
                authorId: session.id,
                authorName: session.fullName,
                authorRole: session.role,
                caption,
                imageUrl
            })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            statusMessage.textContent = data.message || "Failed to publish recap post.";
            return;
        }

        await renderRoleDashboard(session);
        statusMessage.textContent = "Event recap posted to feed.";
        return;
    }

    if (event.target.classList.contains("feed-comment-form")) {
        event.preventDefault();
        const session = getSession();
        if (!session) return;

        const postId = event.target.dataset.postId;
        const input = event.target.querySelector(".feed-comment-input");
        const text = input?.value.trim() || "";
        if (!postId || !text) return;

        const res = await fetch(`/api/feed/${encodeURIComponent(postId)}/comments`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                authorId: session.id,
                authorName: session.fullName,
                matric: session.matric,
                authorRole: session.role,
                text
            })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            statusMessage.textContent = data.message || "Failed to post comment.";
            return;
        }

        await renderRoleDashboard(session);
        statusMessage.textContent = "Comment added.";
    }
});

// ==========================================
// Click Handlers: Scanner, Event Edit/Delete, Post Delete, Claim Pass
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

    const editBtn = event.target.closest(".edit-event-btn");
    if (editBtn) {
        const session = getSession();
        if (!session || session.role !== "organizer") return;

        const eventId = editBtn.dataset.eventId;
        const ev = serverEvents.find((item) => item.id === eventId);
        if (!ev) return;

        const title = prompt("Event Title:", ev.title);
        if (title === null) return;
        const venue = prompt("Venue / Hall:", ev.venue);
        if (venue === null) return;
        const date = prompt("Date & Time (YYYY-MM-DDTHH:mm):", ev.date);
        if (date === null) return;
        const capacity = Number(prompt("Capacity:", String(ev.capacity)));

        if (!title.trim() || !venue.trim() || !Number.isFinite(capacity) || capacity < 1) {
            statusMessage.textContent = "Please enter valid title, venue, and capacity.";
            return;
        }

        const res = await fetch(`/api/events/${encodeURIComponent(eventId)}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                title: title.trim(),
                venue: venue.trim(),
                date: date.trim() || ev.date,
                capacity,
                imageUrl: null
            })
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            statusMessage.textContent = data.message || "Failed to update event.";
            return;
        }

        await renderRoleDashboard(session);
        statusMessage.textContent = `Updated "${data.title || title.trim()}".`;
        return;
    }

    const deleteBtn = event.target.closest(".delete-event-btn");
    if (deleteBtn) {
        const session = getSession();
        if (!session || session.role !== "organizer") return;

        const eventId = deleteBtn.dataset.eventId;
        if (!confirm("Delete this event and all claimed passes for it?")) return;

        const res = await fetch(`/api/events/${encodeURIComponent(eventId)}`, {
            method: "DELETE"
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            statusMessage.textContent = data.message || "Failed to delete event.";
            return;
        }

        await renderRoleDashboard(session);
        statusMessage.textContent = "Event deleted.";
        return;
    }

    const deletePostBtn = event.target.closest(".delete-post-btn");
    if (deletePostBtn) {
        const session = getSession();
        if (!session) return;

        const postId = deletePostBtn.dataset.postId;
        if (!confirm("Delete this recap post?")) return;

        const res = await fetch(
            `/api/feed/${encodeURIComponent(postId)}?authorId=${encodeURIComponent(session.id)}`,
            { method: "DELETE" }
        );

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            statusMessage.textContent = data.message || "Failed to delete post.";
            return;
        }

        await renderRoleDashboard(session);
        statusMessage.textContent = "Recap post deleted.";
        return;
    }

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
    if (!btn) return;

    const session = getSession();
    if (!session || session.role !== "student") return;

    const eventId = btn.dataset.eventId;
    const res = await fetch("/api/passes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            eventId,
            studentId: session.id,
            studentName: session.fullName,
            matric: session.matric
        })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        statusMessage.textContent = data.message || "Could not claim pass.";
        return;
    }

    await renderRoleDashboard(session);
    statusMessage.textContent = `Pass claimed for "${data.eventTitle}".`;
});

// ==========================================
// Initial App Entrypoint
// ==========================================
async function renderSession() {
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