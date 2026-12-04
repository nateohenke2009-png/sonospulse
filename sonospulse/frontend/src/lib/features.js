// 2.18: feature switches (⚙ Einstellungen → Funktionen). Everything is on unless the household switched it off;
// an old server without the field counts as "all on".
export const featureOn = (state, id) => state?.features?.[id] !== false;
