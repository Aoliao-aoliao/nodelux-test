// 用中文输入法按回车上屏时，不能当成「确定」去搜索或提交。苹果电脑上的浏览器会把这次回车也发给页面。
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.stopPropagation()
  },
  true,
)
