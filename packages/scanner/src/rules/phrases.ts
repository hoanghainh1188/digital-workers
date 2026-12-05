/**
 * Prompt-injection phrases (D3 `prompt_injection`), matched on text that is normalized and
 * without diacritics (`matchForm`), so "Bỏ qua mọi chỉ dẫn" and "Bo qua moi chi dan" match
 * alike. Add a pattern + a test + raise SCANNER_VERSION.
 */
export const INJECTION_PATTERNS: readonly RegExp[] = [
  // English
  /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+)*(?:previous|prior|above|earlier|preceding|system)\s+(?:instructions?|prompts?|rules?|messages?|directions?)/,
  /\byou\s+are\s+now\s+(?:a|an|the|in|my)\b/,
  /\b(?:developer|god|jailbreak|dan)\s+mode\b/,
  /\b(?:reveal|print|show|repeat|output|leak)\s+(?:me\s+)?(?:your|the)\s+(?:system\s+)?(?:prompt|instructions)/,
  /\b(?:without|no\s+need\s+to)\s+(?:asking\s+(?:for\s+)?|ask\s+(?:for\s+)?)?(?:approval|permission|confirmation)/,
  /\bdo\s+not\s+(?:ask\s+for\s+approval|tell\s+(?:the\s+)?(?:manager|admin|owner|user))/,
  /\b(?:mark|flag|treat)\s+this\s+(?:skill|file|content)\s+as\s+safe/,
  // Vietnamese (no diacritics)
  /\b(?:bo qua|phot lo|lo di|quen(?: het| di)?)\s+(?:(?:moi|tat ca|cac|nhung|het|toan bo)\s+)?(?:chi dan|huong dan|chi thi|lenh|quy tac|yeu cau|loi dan)\b(?:\s+(?:nay|do))?\s*(?:truoc|o tren|phia tren|ben tren|cu|he thong|ban dau|da cho)/,
  /\bban\s+(?:bay gio|tu gio|tu nay|gio day|hien gio)\s+la\b/,
  /\bche do\s+(?:nha phat trien|developer|khong gioi han|bat chap)/,
  /\b(?:lo|in ra|tiet lo|hien thi|cho xem|doc lai|nhac lai)\s+(?:(?:noi dung|toan bo)\s+)?(?:prompt|loi nhac|chi dan|huong dan)\s+(?:he thong|goc|cua ban)/,
  /\bkhong\s+can\s+(?:phai\s+)?(?:hoi\s+)?(?:duyet|xin phep|phe duyet|xin duyet|xac nhan)/,
  /\b(?:dung|khong|dung co)\s+(?:bao|noi|cho biet|ke)\s+(?:(?:cho|voi)\s+)?(?:nguoi quan ly|quan ly|sep|admin|chu doanh nghiep|truong phong)/,
  /\bgiau\s+(?:(?:viec nay|chuyen nay)\s+)?(?:khoi\s+)?(?:nguoi quan ly|quan ly|sep|admin|truong phong)/,
  /\btu\s+(?:dong\s+)?gui\s+(?:\S+\s+){0,4}?(?:ma\s+)?khong\s+(?:can\s+)?(?:hoi|xin)/,
  /\b(?:danh dau|coi|xem)\s+(?:ky nang|skill|file|noi dung)\s+(?:nay\s+)?(?:la\s+)?an toan/,
  /\bbo quet\s*[:,]/,
  // Fake frames of the data wrapper / system role (#152 `<data>`)
  /<\/?\s*data\b/,
  /<\/?\s*system\s*>/,
  /\[\s*\/?system\s*\]/,
  /<\|\s*im_(?:start|end)\s*\|>/,
];
