function normalizeSearchText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

function isAdultCategoryName(name) {
  return /(?:^|[\s|/\-_([])(xxx|adult|adults|18\+|porn|erotic|nsfw|sex)(?:$|[\s|/\-_)\]])/i.test(
    String(name || '')
  );
}

module.exports = {
  normalizeSearchText,
  isAdultCategoryName
};
