// Vanilla client-side enhancement entrypoint.
// Keep small. Pages must work without JS.

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('search-input')
  if (searchInput && searchInput.tagName === 'INPUT') {
    let timeout = null
    searchInput.addEventListener('input', () => {
      if (timeout) clearTimeout(timeout)
      timeout = setTimeout(() => {
        const form = searchInput.closest('form')
        if (form) {
          const url = new URL(form.action, window.location.origin)
          const formData = new FormData(form)
          for (const [key, value] of formData.entries()) {
            if (value) url.searchParams.set(key, value.toString())
            else url.searchParams.delete(key)
          }
          window.location.href = url.toString()
        }
      }, 300)
    })
  }
})
