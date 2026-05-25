document.addEventListener('DOMContentLoaded', function () {
  var searchInput = document.getElementById('search-input')
  if (!searchInput) return

  var timeoutId = null

  searchInput.addEventListener('input', function () {
    if (timeoutId) clearTimeout(timeoutId)
    timeoutId = setTimeout(function () {
      var query = searchInput.value.trim()
      var url = new URL(window.location.href)
      if (query) {
        url.searchParams.set('q', query)
      } else {
        url.searchParams.delete('q')
      }
      if (window.location.search !== url.search) {
        window.location.href = url.href
      }
    }, 300)
  })
})
