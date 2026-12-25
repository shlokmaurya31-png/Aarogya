import type { LanguageCode } from "@/lib/i18nShell";

/** The authenticator reminder in the app's 11 languages (machine translations, pending native review). {n}: days; {date}: the due date. */
export interface MfaBannerWords { days: string; day: string; rest: string; link: string; week: string; tomorrow: string }
export const MFA_BANNER: Record<LanguageCode, MfaBannerWords> = {
  en: { days: "{n} days left", day: "1 day left", rest: "to set up your authenticator app: from {date}, sign-in will need it.", link: "Set it up now", week: "Reminder: it's required within a week.", tomorrow: "Reminder: it's required from tomorrow." },
  hi: { days: "{n} दिन बाकी", day: "1 दिन बाकी", rest: "अपना ऑथेंटिकेटर ऐप सेट करने के लिए: {date} से साइन इन में इसकी ज़रूरत होगी।", link: "अभी सेट करें", week: "याद दिला दें: एक हफ़्ते के अंदर यह ज़रूरी हो जाएगा।", tomorrow: "याद दिला दें: कल से यह ज़रूरी है।" },
  bn: { days: "আর {n} দিন বাকি", day: "আর 1 দিন বাকি", rest: "আপনার অথেনটিকেটর অ্যাপ সেট আপ করতে: {date} থেকে সাইন ইন করতে এটি লাগবে।", link: "এখনই সেট আপ করুন", week: "মনে করিয়ে দিচ্ছি: এক সপ্তাহের মধ্যে এটি বাধ্যতামূলক হবে।", tomorrow: "মনে করিয়ে দিচ্ছি: আগামীকাল থেকে এটি বাধ্যতামূলক।" },
  mr: { days: "{n} दिवस बाकी", day: "1 दिवस बाकी", rest: "तुमचे ऑथेंटिकेटर ॲप सेट करण्यासाठी: {date} पासून साइन इन करताना ते लागेल.", link: "आता सेट करा", week: "आठवण: एका आठवड्यात ते आवश्यक होईल.", tomorrow: "आठवण: उद्यापासून ते आवश्यक आहे." },
  te: { days: "ఇంకా {n} రోజులు", day: "ఇంకా 1 రోజు", rest: "మీ ఆథెంటికేటర్ యాప్‌ను సెటప్ చేయడానికి: {date} నుండి సైన్ ఇన్‌కు ఇది అవసరం.", link: "ఇప్పుడే సెటప్ చేయండి", week: "గుర్తు: ఒక వారంలో ఇది తప్పనిసరి అవుతుంది.", tomorrow: "గుర్తు: రేపటి నుండి ఇది తప్పనిసరి." },
  ta: { days: "இன்னும் {n} நாட்கள்", day: "இன்னும் 1 நாள்", rest: "உங்கள் அங்கீகார செயலியை அமைக்க: {date} முதல் உள்நுழைய இது தேவை.", link: "இப்போதே அமைக்கவும்", week: "நினைவூட்டல்: ஒரு வாரத்திற்குள் இது கட்டாயமாகும்.", tomorrow: "நினைவூட்டல்: நாளை முதல் இது கட்டாயம்." },
  gu: { days: "{n} દિવસ બાકી", day: "1 દિવસ બાકી", rest: "તમારી ઑથેન્ટિકેટર ઍપ સેટ કરવા માટે: {date} થી સાઇન ઇનમાં તેની જરૂર પડશે.", link: "હમણાં સેટ કરો", week: "યાદ અપાવીએ: એક અઠવાડિયામાં તે જરૂરી બનશે.", tomorrow: "યાદ અપાવીએ: આવતીકાલથી તે જરૂરી છે." },
  ur: { days: "{n} دن باقی", day: "1 دن باقی", rest: "اپنی آتھنٹیکیٹر ایپ سیٹ کرنے کے لیے: {date} سے سائن ان میں اس کی ضرورت ہوگی۔", link: "ابھی سیٹ کریں", week: "یاد دہانی: ایک ہفتے کے اندر یہ لازمی ہو جائے گی۔", tomorrow: "یاد دہانی: کل سے یہ لازمی ہے۔" },
  kn: { days: "ಇನ್ನು {n} ದಿನಗಳು", day: "ಇನ್ನು 1 ದಿನ", rest: "ನಿಮ್ಮ ಅಥೆಂಟಿಕೇಟರ್ ಆ್ಯಪ್ ಹೊಂದಿಸಲು: {date} ರಿಂದ ಸೈನ್ ಇನ್‌ಗೆ ಇದು ಬೇಕಾಗುತ್ತದೆ.", link: "ಈಗಲೇ ಹೊಂದಿಸಿ", week: "ನೆನಪಿಸುವಿಕೆ: ಒಂದು ವಾರದೊಳಗೆ ಇದು ಕಡ್ಡಾಯವಾಗುತ್ತದೆ.", tomorrow: "ನೆನಪಿಸುವಿಕೆ: ನಾಳೆಯಿಂದ ಇದು ಕಡ್ಡಾಯ." },
  or: { days: "ଆଉ {n} ଦିନ ବାକି", day: "ଆଉ 1 ଦିନ ବାକି", rest: "ଆପଣଙ୍କ ଅଥେଣ୍ଟିକେଟର ଆପ୍ ସେଟ୍ କରିବା ପାଇଁ: {date} ରୁ ସାଇନ୍ ଇନ୍ ପାଇଁ ଏହା ଦରକାର ହେବ।", link: "ଏବେ ସେଟ୍ କରନ୍ତୁ", week: "ମନେ ପକାଉଛୁ: ଗୋଟିଏ ସପ୍ତାହ ମଧ୍ୟରେ ଏହା ଆବଶ୍ୟକ ହେବ।", tomorrow: "ମନେ ପକାଉଛୁ: ଆସନ୍ତାକାଲିଠାରୁ ଏହା ଆବଶ୍ୟକ।" },
  ml: { days: "ഇനി {n} ദിവസം", day: "ഇനി 1 ദിവസം", rest: "നിങ്ങളുടെ ഓതന്റിക്കേറ്റർ ആപ്പ് സജ്ജമാക്കാൻ: {date} മുതൽ സൈൻ ഇൻ ചെയ്യാൻ ഇത് വേണം.", link: "ഇപ്പോൾ സജ്ജമാക്കുക", week: "ഓർമ്മപ്പെടുത്തൽ: ഒരാഴ്ചയ്ക്കുള്ളിൽ ഇത് നിർബന്ധമാകും.", tomorrow: "ഓർമ്മപ്പെടുത്തൽ: നാളെ മുതൽ ഇത് നിർബന്ധമാണ്." },
};

export function mfaBannerText(lang: LanguageCode, daysLeft: number, dueBy: string) {
  const w = MFA_BANNER[lang];
  const date = new Date(dueBy).toLocaleDateString(`${lang}-IN`, { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  return { link: w.link, week: w.week, tomorrow: w.tomorrow, left: daysLeft === 1 ? w.day : w.days.replace("{n}", String(daysLeft)), rest: w.rest.replace("{date}", date) };
}
