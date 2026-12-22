
const $ = id => document.getElementById(id);

let user = null;
let chats = [];
let activeChat = null;
let sending = false;
let googleReady = false;

const input = $("messageInput");

function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2500);
}

async function api(path, options = {}) {
  const response = await fetch("/api/" + path, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Something went wrong.");
  }

  return data;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function formatText(text) {
  let html = escapeHTML(text);

  html = html.replace(/```([\s\S]*?)```/g, (_, code) =>
    "<pre><code>" + code + "</code></pre>"
  );

  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*(.*?)\*/g, "<em>$1</em>");
  html = html.replace(/\n/g, "<br>");

  return html;
}

function updateProfile() {
  if (!user) return;

  $("userName").textContent = user.name || "User";
  $("userEmail").textContent = user.email || "";
  $("avatar").textContent = (user.name || "G")[0].toUpperCase();
  $("signOutButton").classList.remove("hidden");
  $("loginPrompt").classList.add("hidden");
}

function showGuest() {
  $("userName").textContent = "Guest";
  $("userEmail").textContent = "Not signed in";
  $("avatar").textContent = "G";
  $("signOutButton").classList.add("hidden");
  $("loginPrompt").classList.remove("hidden");
}

function showWelcome() {
  $("welcome").style.display = "block";
  $("messages").style.display = "none";
  $("messages").innerHTML = "";
}

function renderMessage(role, content) {
  const div = document.createElement("div");
  div.className = "message";

  const avatar = role === "assistant" ? "G" : (user?.name || "Y")[0].toUpperCase();
  const label = role === "assistant" ? "Gursahib's AI" : "You";

  div.innerHTML = `
    <div class="message-avatar">${escapeHTML(avatar)}</div>
    <div class="message-content">
      <div class="message-role">${label}</div>
      <div class="message-body">${formatText(content)}</div>
      ${role === "assistant" ? `
        <div class="message-actions">
          <button class="copy-message">Copy</button>
        </div>` : ""}
    </div>
  `;

  const copy = div.querySelector(".copy-message");
  if (copy) {
    copy.addEventListener("click", async () => {
      await navigator.clipboard.writeText(content);
      toast("Copied!");
    });
  }

  $("messages").appendChild(div);
  $("chatArea").scrollTop = $("chatArea").scrollHeight;
}

function renderHistory() {
  const history = $("chatHistory");
  history.innerHTML = "";

  if (!chats.length) {
    history.innerHTML = '<p class="empty-history">No conversations yet.</p>';
    return;
  }

  chats.forEach(chat => {
    const row = document.createElement("div");
    row.className = "history-item" + (chat.id === activeChat ? " active" : "");

    const title = document.createElement("span");
    title.className = "history-title";
    title.textContent = chat.title;

    const rename = document.createElement("button");
    rename.className = "history-rename";
    rename.textContent = "✎";
    rename.title = "Rename chat";

    const del = document.createElement("button");
    del.className = "history-delete";
    del.textContent = "×";
    del.title = "Delete chat";

    row.append(title, rename, del);

    title.addEventListener("click", () => openChat(chat.id));

    rename.addEventListener("click", async event => {
      event.stopPropagation();
      const next = prompt("Enter a new conversation name:", chat.title);
      if (!next || !next.trim()) return;

      try {
        await api("chats/" + chat.id, {
          method: "PATCH",
          body: JSON.stringify({ title: next.trim() })
        });
        await loadChats();
        toast("Chat renamed.");
      } catch (error) {
        toast(error.message);
      }
    });

    del.addEventListener("click", async event => {
      event.stopPropagation();
      if (!confirm("Delete this conversation permanently?")) return;

      try {
        await api("chats/" + chat.id, { method: "DELETE" });
        if (activeChat === chat.id) {
          activeChat = null;
          showWelcome();
        }
        await loadChats();
        toast("Conversation deleted.");
      } catch (error) {
        toast(error.message);
      }
    });

    history.appendChild(row);
  });
}

async function loadChats() {
  const data = await api("chats");
  chats = data.chats || [];
  renderHistory();
}

async function openChat(id) {
  try {
    const data = await api("chats/" + id);
    activeChat = id;

    $("welcome").style.display = "none";
    $("messages").style.display = "block";
    $("messages").innerHTML = "";

    (data.messages || []).forEach(message => {
      renderMessage(message.role, message.content);
    });

    renderHistory();
  } catch (error) {
    toast(error.message);
  }
}

async function newChat() {
  if (!user) {
    openLogin();
    return;
  }

  try {
    const data = await api("chats", {
      method: "POST",
      body: JSON.stringify({})
    });

    activeChat = data.chat.id;
    await loadChats();
    showWelcome();
    input.focus();
    $("sidebar").classList.remove("open");
  } catch (error) {
    toast(error.message);
  }
}

async function sendMessage(text) {
  if (!user) {
    openLogin();
    return;
  }

  if (sending || !text.trim()) return;

  sending = true;
  $("sendButton").disabled = true;

  try {
    if (!activeChat) {
      const created = await api("chats", {
        method: "POST",
        body: JSON.stringify({})
      });
      activeChat = created.chat.id;
    }

    $("welcome").style.display = "none";
    $("messages").style.display = "block";

    renderMessage("user", text);

    const loading = document.createElement("div");
    loading.className = "message";
    loading.id = "thinking";
    loading.innerHTML = `
      <div class="message-avatar">G</div>
      <div class="message-content">
        <div class="message-role">Gursahib's AI</div>
        <div class="message-body">Thinking...</div>
      </div>
    `;
    $("messages").appendChild(loading);

    const result = await api("chats/" + activeChat + "/messages", {
      method: "POST",
      body: JSON.stringify({ message: text })
    });

    loading.remove();
    renderMessage("assistant", result.message.content);

    await loadChats();
  } catch (error) {
    const loading = $("thinking");
    if (loading) loading.remove();
    toast(error.message);
  } finally {
    sending = false;
    $("sendButton").disabled = false;
    input.focus();
  }
}

function openLogin() {
  $("loginError").textContent = "";
  $("loginModal").classList.remove("hidden");
  initializeGoogle();
}

function closeLogin() {
  $("loginModal").classList.add("hidden");
}

function initializeGoogle() {
  if (!window.google?.accounts?.id) {
    setTimeout(initializeGoogle, 500);
    return;
  }

  if (googleReady) return;

  api("config").then(config => {
    if (!config.googleClientId) {
      $("loginError").textContent = "Google login has not been configured yet.";
      return;
    }

    google.accounts.id.initialize({
      client_id: config.googleClientId,
      callback: handleGoogleLogin
    });

    google.accounts.id.renderButton($("googleButton"), {
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "continue_with",
      width: 280
    });

    googleReady = true;
  }).catch(error => {
    $("loginError").textContent = error.message;
  });
}

async function handleGoogleLogin(response) {
  try {
    const result = await api("auth/google", {
      method: "POST",
      body: JSON.stringify({ credential: response.credential })
    });

    user = result.user;
    closeLogin();
    updateProfile();
    await loadChats();
    showWelcome();
    toast("Welcome to Gursahib's AI!");
  } catch (error) {
    $("loginError").textContent = error.message;
  }
}

async function logout() {
  try {
    await api("auth/logout", { method: "POST" });
  } catch (_) {}

  user = null;
  chats = [];
  activeChat = null;
  renderHistory();
  showGuest();
  showWelcome();
  toast("Signed out.");
}

$("chatForm").addEventListener("submit", event => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";
  input.style.height = "auto";
  sendMessage(text);
});

input.addEventListener("input", () => {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 180) + "px";
});

input.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("chatForm").requestSubmit();
  }
});

$("newChat").addEventListener("click", newChat);
$("signInButton").addEventListener("click", openLogin);
$("welcomeSignIn").addEventListener("click", openLogin);
$("closeModal").addEventListener("click", closeLogin);
$("signOutButton").addEventListener("click", logout);

$("themeToggle").addEventListener("click", () => {
  document.body.classList.toggle("light");
  localStorage.setItem("gursahib-theme",
    document.body.classList.contains("light") ? "light" : "dark");
});

$("menuButton").addEventListener("click", () => {
  $("sidebar").classList.add("open");
});

$("closeSidebar").addEventListener("click", () => {
  $("sidebar").classList.remove("open");
});

document.querySelectorAll(".suggestion").forEach(button => {
  button.addEventListener("click", () => {
    input.value = button.dataset.prompt;
    $("chatForm").requestSubmit();
  });
});

if (localStorage.getItem("gursahib-theme") === "light") {
  document.body.classList.add("light");
}

async function initializeApp() {
  showWelcome();

  try {
    const result = await api("auth/me");

    if (result.user) {
      user = result.user;
      updateProfile();
      await loadChats();
    } else {
      showGuest();
    }
  } catch (error) {
    showGuest();
    toast("Could not connect to the server.");
  }
}

initializeApp();
