// প্রতি কত বার সফল আনলকের পর পরের ক্যাটাগরিতে যাবে
const UNLOCKS_PER_CATEGORY = 2;

// ক্যাটাগরির ক্রম ও কোনগুলো আসবে, এখানে ঠিক করুন
const categoryOrder = [
  "soil1",
  "soil2",
  "hygiene1",
  "hygiene2",
  "universe1",
  "universe2",
  "lifeSafety",
  // "word",   // বাদ দিতে চাইলে লাইনটি মুছুন বা // দিয়ে রাখুন
];

function getCurrentCategoryIndex(attemptCount) {
  return (
    Math.floor(attemptCount / UNLOCKS_PER_CATEGORY) % categoryOrder.length
  );
}

function getWordsForCategory(attemptCount) {
  const category = categoryOrder[getCurrentCategoryIndex(attemptCount)];
  return {
    category,
    words: masterWordList[category],
  };
}

/**
 * ইনপুট টেক্সট বিশ্লেষণ করে প্রতিটি শব্দ ঠিক/ভুল চিহ্নিত করে।
 *  - required : সঠিক শব্দের Set (lowercase)
 *  - caret    : কার্সরের অবস্থান (লাইভ মোডে চলতি শব্দ লাল করা এড়াতে)
 *  - isFinal  : true হলে (Unlock চাপলে) সব শব্দ সম্পূর্ণ ধরা হয়
 *
 * নিয়ম: প্রতিটি সঠিক শব্দ শুধু প্রথমবার "ঠিক"; পুনরাবৃত্তি বা ভুল শব্দ "ভুল"।
 */
function evaluateInput(text, required, caret, isFinal) {
  const parts = text.split(/([\s,]+)/); // বিজোড় ইনডেক্স = বিভাজক (স্পেস/কমা)
  const seen = new Set();
  let wrongCount = 0;
  let pos = 0;

  const items = parts.map((part, i) => {
    const start = pos;
    const end = pos + part.length;
    pos = end;

    if (i % 2 === 1 || part === "") {
      return { text: part, isWord: false, cls: "" };
    }

    const word = part.toLowerCase();
    const complete = isFinal || i < parts.length - 1; // পরে বিভাজক থাকলে শব্দ সম্পূর্ণ
    const editing = !isFinal && caret >= start && caret <= end;
    const isValid = required.has(word) && !seen.has(word);

    if (complete) {
      if (isValid) seen.add(word);
      else wrongCount++;
    }

    let cls = "";
    if (complete && !editing) cls = isValid ? "correct" : "wrong";
    return { text: part, isWord: true, cls };
  });

  return { items, validCount: seen.size, wrongCount };
}