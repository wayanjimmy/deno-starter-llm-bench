document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('search-input')
  if (!searchInput) return

  let timer

  searchInput.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const q = searchInput.value.trim()
      const url = q ? `/incidents?q=${encodeURIComponent(q)}` : '/incidents'
      window.location.href = url
    }, 300)
  })
})
