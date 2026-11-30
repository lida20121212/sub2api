for (const panel of document.querySelectorAll('.code-panel')) {
  const copyButton = panel.querySelector('button[data-copy]');
  const code = panel.querySelector('pre code');
  const status = panel.querySelector('[role="status"]');
  if (!copyButton || !code || !status) continue;
  copyButton.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard || !window.isSecureContext) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(code.textContent);
      status.textContent = '已复制，请先替换示例参数';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(code);
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = '已选中示例，请手动复制';
    }
  });
}
