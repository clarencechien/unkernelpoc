for (const button of document.querySelectorAll('[data-copy]')) {
  const label = button.textContent;
  let reset;
  button.addEventListener('click', async () => {
    const block = document.getElementById(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(block.textContent);
      button.textContent = '已複製';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(block);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = '已選取，可手動複製';
    }
    clearTimeout(reset);
    reset = setTimeout(() => { button.textContent = label; }, 2400);
  });
}
