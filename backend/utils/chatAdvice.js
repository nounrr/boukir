// Route practical advice to the stronger model in every supported language.
const COMPLEX_PATTERNS = [
  /\b(fuit|fuite|coule|goutte|humid|moisi|fissur|cass|abim|decoll|ecaill|bouch|rouill|grill|ne marche|marche pas|fonctionne pas|panne|probleme|repar|refaire|renov)/,
  /\b(comment|pourquoi|que faire|quoi faire|conseil|difference|compar|lequel|laquelle|meilleur|choisir|combien de|quelle quantit|quels? .{0,40}\bpour\b|quelles? .{0,40}\bpour\b|pour (mon|ma|mes|un|une|le|la|les|du|des|l'|faire|poser|fixer|coller|peindre) )/,
  /\b(mahloul|mkhsr|tkhser|ma khdamch|makhdamch|chno ndir|kifach|kifax|mochkil)/,
  /(تسرب|يسيل|رطوبة|شق|مكسور|خربان|عطل|مشكل|كيفاش|كيف|لماذا|علاش|نصيحة|اصلح|اصلاح|إصلاح|شنو ندير|ما خدامش)/,
  /(أسهل|اسهل|أفضل|افضل|احسن|أحسن|طريقة|طريقه|خطوات|نصبغ|ندهن|نلون|الادوات|الأدوات|شنو خاصني|شنو نحتاج|باش نبدا|باش نبدأ)/,
  /\b(ashal|ashel|ahsan|tariqa|tari9a|nsbagh|nsbegh|chno khasni|chno khassni|chno nhtaj)\b/,
  /\b(leak|broken|crack|damp|mould|mold|repair|fix|how (do|to|can|much|many)|why|which (one|is better)|advice|recommend)/,
];

export function classifyChatQuestion(history) {
  const turns = (Array.isArray(history) ? history : [])
    .filter((message) => message?.role === 'user' && typeof message.content === 'string')
    .slice(-3);
  const last = turns.at(-1)?.content || '';
  if (last.length > 140) return 'long';
  for (const turn of turns) {
    const text = turn.content.toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/[’`]/g, "'");
    if (COMPLEX_PATTERNS.some((pattern) => pattern.test(text))) return 'problem-or-advice';
  }
  return 'simple';
}

// Cards must be explicitly selected from catalogue results, not every match.
export function selectChatProducts(lists, selectedIds, limit = 8) {
  const found = new Map((lists || []).flat().map((product) => [Number(product.id), product]));
  return [...new Set((selectedIds || []).map(Number))]
    .filter((id) => Number.isInteger(id) && found.has(id))
    .slice(0, limit).map((id) => found.get(id));
}
