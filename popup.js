const categoryDiv = document.querySelector("#category");
const wordListDiv = document.querySelector("#wordList");
const inputField = document.querySelector("#inputField");
const progressText = document.querySelector("#progress");
const message = document.querySelector("#message");
const timer = document.querySelector("#timer");
const submitBtn = document.querySelector("#submitBtn");

const meaningDiv = document.querySelector("#meaning");

const budgetDiv = document.querySelector("#budget");
let limitReached = false;

// ---------- বাংলা voice খোঁজা ----------
let bengaliVoice = null;
let voiceWarned = false;

function loadVoices() {
  const voices = speechSynthesis.getVoices();
  bengaliVoice =
    voices.find((v) => v.lang.toLowerCase().startsWith("bn")) || null;
}
loadVoices();
speechSynthesis.addEventListener("voiceschanged", loadVoices);

// ================== কনফিগ ==================
const TIME_LIMIT_S = 500; // এক রাউন্ডে টাইপ করার সময়
const COOLDOWN_S = 20; // সময় শেষ হলে এত সেকেন্ড অপেক্ষা, তারপর নতুন রাউন্ড
// ===========================================

let words = [];
let required = new Set();
let category = "";
let roundStart = Date.now();
let typingEnabled = true;
let lastPhase = "typing";
let tickInterval = null;
let unlockedDone = false;

// ---------- শুরু ----------

async function init() {
  const res = await chrome.storage.local.get(["attemptCount", "roundStart"]);
  const attemptCount = res.attemptCount || 0;

  const result = getWordsForCategory(attemptCount);
  words = result.words;
  category = result.category;
  required = new Set(words.map((w) => w.toLowerCase()));

  categoryDiv.innerText = `Category: ${category}`;
    const status = await chrome.runtime.sendMessage({ type: "GET_STATUS" });
  if (status) {
    if (status.limitReached) {
      enterLimitMode();
      return; // টাইমার বা শব্দ কিছুই চালু হবে না
    }
    const leftMin = Math.max(
      0,
      Math.ceil((status.limitMs - status.usedMs) / 60000)
    );
    budgetDiv.innerText = `📊 আজ আর ${leftMin} মিনিট ব্রাউজ করা যাবে`;
  }
  wordListDiv.innerText = words.join(", ");

  // টাইমার রিলোডে রিসেট হয় না: শুরুর সময় storage-এ থাকে
  if (res.roundStart) {
    roundStart = res.roundStart;
  } else {
    roundStart = Date.now();
    await chrome.storage.local.set({ roundStart });
  }

  tick();
  tickInterval = setInterval(tick, 1000);
  inputField.focus();
}

// অন্য লক-ট্যাব থেকে roundStart বদলালে সিঙ্ক রাখা
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.roundStart && changes.roundStart.newValue) {
    roundStart = changes.roundStart.newValue;
  }
});

// ---------- টাইমার (সময় শেষ → অপেক্ষা → নতুন রাউন্ড) ----------

function setTyping(enabled) {
  if (typingEnabled === enabled) return;
  typingEnabled = enabled;
  inputField.setAttribute("contenteditable", enabled ? "true" : "false");
  submitBtn.disabled = !enabled;
  if (enabled) inputField.focus();
}

function tick() {
    if (unlockedDone || limitReached) return;

  const cycle = TIME_LIMIT_S + COOLDOWN_S;
  const elapsed = Math.floor((Date.now() - roundStart) / 1000) % cycle;

  if (elapsed < TIME_LIMIT_S) {
    if (lastPhase === "cooldown") {
      // নতুন রাউন্ড শুরু
      inputField.textContent = "";
      progressText.innerText = "";
      message.innerText = "";
    }
    lastPhase = "typing";
    setTyping(true);
    timer.innerText = `⏳ Time left: ${TIME_LIMIT_S - elapsed}s`;
  } else {
    lastPhase = "cooldown";
    setTyping(false);
    message.innerText = "⛔ Time's up!";
    timer.innerText = `🔁 ${cycle - elapsed}s পরে নতুন চেষ্টা শুরু হবে`;
  }
}

// ---------- কার্সর সেভ/রিস্টোর (লাইভ রঙ করার সময় কার্সর যেন না সরে) ----------

function getCaretOffset(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
    return el.textContent.length;
  }
  const range = sel.getRangeAt(0);
  const pre = range.cloneRange();
  pre.selectNodeContents(el);
  pre.setEnd(range.endContainer, range.endOffset);
  return pre.toString().length;
}

function setCaretOffset(el, offset) {
  const sel = window.getSelection();
  const range = document.createRange();
  let remaining = offset;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node;

  while ((node = walker.nextNode())) {
    if (remaining <= node.length) {
      range.setStart(node, remaining);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    remaining -= node.length;
  }

  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

// ---------- রেন্ডার ----------

function render(items) {
  inputField.textContent = "";
  for (const item of items) {
    if (!item.isWord) {
      if (item.text) inputField.append(document.createTextNode(item.text));
      continue;
    }
    const span = document.createElement("span");
    if (item.cls) span.className = item.cls;
    span.textContent = item.text; // textContent: HTML injection নিরাপদ
    inputField.append(span);
  }
}

function liveUpdate() {
  const text = inputField.textContent;
  const caret = getCaretOffset(inputField);
  const { items, validCount } = evaluateInput(text, required, caret, false);

  render(items);
  setCaretOffset(inputField, caret);
  progressText.innerText = `${validCount}/${required.size} correct`;
}

// ---------- উচ্চারণ ----------

function speakWord(word) {
  const key = word.toLowerCase();
  const meaning = wordMeanings[key];
  const isRequired = required.has(key);

  speechSynthesis.cancel(); // আগেরটা বন্ধ

  // ১. ইংরেজি উচ্চারণ (একটু ধীরে)
  const en = new SpeechSynthesisUtterance(word);
  en.lang = "en-US";
  en.rate = 0.85;
  speechSynthesis.speak(en);

  // ২. বাংলা অর্থ (শুধু তালিকার সঠিক শব্দের জন্য)
  if (isRequired && meaning) {
    meaningDiv.innerText = `${word} = ${meaning}`;

    if (bengaliVoice) {
      const bn = new SpeechSynthesisUtterance(meaning);
      bn.voice = bengaliVoice;
      bn.lang = bengaliVoice.lang;
      speechSynthesis.speak(bn);
    } else if (!voiceWarned) {
      voiceWarned = true;
      meaningDiv.innerText += "  (এই কম্পিউটারে বাংলা voice নেই, তাই শুধু লেখা দেখানো হচ্ছে)";
    }
  } else {
    meaningDiv.innerText = "";
  }
}

function speakLastWord() {
  const caret = getCaretOffset(inputField);
  const before = inputField.textContent.slice(0, caret).trim();
  const last = before.split(/[\s,]+/).pop();
  if (last) speakWord(last);
}

// ---------- ইনপুট ইভেন্ট ----------

inputField.addEventListener("input", (e) => {
  if (!typingEnabled) return;
  if (e.inputType === "insertText" && e.data === " ") speakLastWord();
  liveUpdate();
});

inputField.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault(); // নতুন লাইন নয়, Unlock চেষ্টা
    submit();
  }
});

// কপি-পেস্ট / ড্র্যাগ-ড্রপ বন্ধ: সব শব্দ টাইপ করতে হবে
["paste", "drop"].forEach((evt) =>
  inputField.addEventListener(evt, (e) => {
    e.preventDefault();
    message.innerText = "✋ Paste করা যাবে না, নিজে টাইপ করুন";
  })
);


function enterLimitMode() {
  limitReached = true;
  setTyping(false);
  categoryDiv.innerText = "";
  wordListDiv.style.display = "none";
  inputField.style.display = "none";
  submitBtn.style.display = "none";
  timer.innerText = "";
  progressText.innerText = "";
  meaningDiv.innerText = "";
  budgetDiv.innerText = "";
  message.innerText =
    "⛔ আজকের ব্রাউজিং সীমা শেষ। আগামীকাল আবার ব্যবহার করতে পারবেন।";
}
// ---------- Unlock ----------

async function unlock() {
  let res;
  try {
    res = await chrome.runtime.sendMessage({ type: "WORDS_OK" });
  } catch (err) {
    message.innerText = "⚠️ background-এর সাথে যোগাযোগ হয়নি: " + err.message;
    return;
  }

  if (!res) {
    message.innerText =
      "⚠️ background উত্তর দেয়নি: এক্সটেনশন Reload দিন (পুরনো কোড চলছে হতে পারে)";
    return;
  }

  if (res.ok) {
    unlockedDone = true;
    clearInterval(tickInterval);
    timer.innerText = "";
    message.innerText = "✅ Unlocked!";
  } else if (res.reason === "limit") {
    enterLimitMode();
  } else {
    message.innerText = "⚠️ সমস্যা হয়েছে, আবার চেষ্টা করুন";
  }
}

async function submit() {
  if (!typingEnabled || unlockedDone) return;

  const text = inputField.textContent;
  const { items, validCount, wrongCount } = evaluateInput(
    text,
    required,
    -1,
    true
  );

  render(items);
  setCaretOffset(inputField, inputField.textContent.length);
  progressText.innerText = `${validCount}/${required.size} correct`;

  if (validCount === required.size && wrongCount === 0) {
    await unlock();
  } else if (wrongCount > 0) {
    message.innerText = "❌ ভুল বা পুনরাবৃত্ত শব্দ আছে (লাল শব্দগুলো মুছুন)";
  } else {
    message.innerText = `⚠️ আরও ${required.size - validCount}টি শব্দ বাকি`;
  }
}

submitBtn.addEventListener("click", submit);

init();