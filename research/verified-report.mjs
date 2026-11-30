// A Pi study artifact includes the model's draft rationale. Publish its executable
// decisions and measured evidence. Preserve the original prose in the Git checkpoint.
export function verifiedReport(draft, state) {
  const notes = state.rounds.map(round => round.rationale).filter(Boolean);
  if (state.design?.hypothesis) {
    const sampled = state.design.form === 'structured'
      ? 'Pi 選定每 ' + state.design.period + ' 個檔案取樣一次。'
      : 'Pi 撰寫下列取樣運算式。';
    draft = draft.replace(state.design.hypothesis, () => sampled +
      '每個檔案都執行 stat；read 讀回所選檔案的完整內容，hash 計算 SHA-256。下列次數來自實際操作清單。');
  }
  for (const note of new Set(notes)) {
    draft = draft.replaceAll(note, '');
  }
  return draft;
}
