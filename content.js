// প্রতি ৫ সেকেন্ডে background-কে জিজ্ঞেস করে: এই ট্যাব লক করতে হবে কিনা।
// লক করার সিদ্ধান্ত ও কাজ background.js-এ হয়।
const CHECK_EVERY_MS = 5000;

const timer = setInterval(ping, CHECK_EVERY_MS);

function ping() {
  try {
    chrome.runtime.sendMessage({ type: "CHECK_LOCK" }, () => {
      void chrome.runtime.lastError; // error চুপচাপ উপেক্ষা
    });
  } catch (err) {
    // এক্সটেনশন Reload/Update হলে পুরনো script এখানে আসে, তখন বন্ধ করে দিই
    clearInterval(timer);
  }
}

ping();