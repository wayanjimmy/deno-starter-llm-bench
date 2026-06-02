// Vanilla client-side enhancement entrypoint.

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('search-input')
  if (!searchInput) return
  let debounceTimer = null
  const triggerSearch = () => {
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      const query = searchInput.value.trim()
      window.location.href = query ? `/incidents?q=${encodeURIComponent(query)}` : '/incidents'
    }, 250)
  }
  searchInput.addEventListener('input', triggerSearch)
  searchInput.addEventListener('change', triggerSearch)
})
