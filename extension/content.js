(() => {
  const main = () => document.querySelector("div[role='main']");

  function extractEmail() {
    const root = main();
    const subject = root?.querySelector("h2.hP")?.innerText.trim() || "";
    // Latest expanded message; sender and date come from the SAME message
    const bodies = [...(root?.querySelectorAll("div.a3s") || [])].filter((el) => el.innerText.trim());
    const bodyEl = bodies.at(-1);
    if (!subject || !bodyEl) return null;
    const item = bodyEl.closest("div.adn") || bodyEl.closest("div[role='listitem']") || root;
    const senderEl = item.querySelector("span.gD");
    const dateEl = item.querySelector("span.g3");
    return {
      subject,
      sender: senderEl?.getAttribute("email") || senderEl?.innerText.trim() || "",
      date: dateEl?.getAttribute("title") || dateEl?.innerText.trim() || "",
      body: bodyEl.innerText.trim().slice(0, 20000),
      url: location.href
    };
  }

  const replyBox = () => main()?.querySelector("div[contenteditable='true'][role='textbox']");

  async function insertReply(text, subject) {
    const clean = (s) => (s || "").replace(/^((re|fwd?):\s*)+/i, "").replace(/\s+/g, " ").trim().toLowerCase();
    // Wait for the thread to load, and refuse to paste into a different one
    let open = "";
    for (let i = 0; i < 50 && open !== clean(subject); i++) {
      open = clean(main()?.querySelector("h2.hP")?.innerText);
      if (open !== clean(subject)) await new Promise((r) => setTimeout(r, 100));
    }
    if (open !== clean(subject)) return { ok: false, error: "This draft belongs to a different email." };
    let box = replyBox();
    if (!box) {
      // Opens the reply box only. Nothing is ever sent.
      main()?.querySelector("span.ams.bkH")?.click();
      for (let i = 0; i < 20 && !box; i++) {
        await new Promise((r) => setTimeout(r, 100));
        box = replyBox();
      }
    }
    if (!box) return { ok: false, error: "Click Reply in Gmail, then Insert again." };
    const fragment = document.createDocumentFragment();
    for (const line of text.split("\n")) {
      const div = document.createElement("div");
      if (line) div.textContent = line;
      else div.appendChild(document.createElement("br"));
      fragment.appendChild(div);
    }
    box.prepend(fragment); // keeps signature and quoted text
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
    return { ok: true };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_EMAIL") {
      sendResponse({ email: extractEmail() });
    } else if (message?.type === "INSERT_REPLY") {
      insertReply(message.text, message.subject).then(sendResponse);
      return true;
    }
  });
})();
