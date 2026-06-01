document.addEventListener('DOMContentLoaded', () => {
  const search = document.getElementById('search-input')
  if (search && search instanceof HTMLInputElement) {
    let timer
    search.addEventListener('input', () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const value = search.value
        window.location.href = `/incidents?q=${encodeURIComponent(value)}`
      }, 300)
    })
  }
})
