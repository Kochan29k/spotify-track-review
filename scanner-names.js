// Shared by the offline matcher and catalog search. Loose keys only suggest candidates.
'use strict';
const ScannerNames = (() => {
  const letters = {
    а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',
    к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',
    х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
    і:'i',ї:'yi',є:'ye',ґ:'g'
  };
  const latin = text => String(text??'').normalize('NFKC').toLowerCase()
    .replace(/[а-яёіїєґ]/gu,c=>letters[c]).normalize('NFD').replace(/\p{M}/gu,'')
    .replace(/[^\p{L}\p{N}]/gu,'');
  const loose = s => latin(s).replace(/shch|sch/g,'shch').replace(/kh/g,'h')
    .replace(/yo/g,'e').replace(/ya|ja/g,'ia').replace(/yu|ju/g,'iu')
    .replace(/[yj]/g,'i');
  function keys(text) {
    const key=latin(text);
    const list=[key];
    if (key.length>=3) list.push(loose(text));
    if (/ё/i.test(text)) list.push(latin(text.replace(/ё/gi,'yo')));
    return [...new Set(list.filter(Boolean))];
  }
  const equivalent=(a,b)=>keys(a).some(k=>keys(b).includes(k));
  const crossScript=(a,b)=>/[а-яё]/i.test(a)!==/[а-яё]/i.test(b) && /[a-z]/i.test(a+b);
  return {latin,loose,keys,equivalent,crossScript};
})();
if (typeof module!=='undefined') module.exports=ScannerNames;
