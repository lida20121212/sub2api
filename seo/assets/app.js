const copyButton = document.querySelector('#copy-code');
const code = document.querySelector('#request-code');
const status = document.querySelector('#copy-status');
if (copyButton && code && status) {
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
