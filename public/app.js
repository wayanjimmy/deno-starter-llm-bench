document.addEventListener('DOMContentLoaded', function () {
  var searchInput = document.getElementById('search-input')
  if (!searchInput) return
  var debounceTimer
  searchInput.addEventListener('input', function () {
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(function () {
      var url = new URL(window.location.href)
      url.searchParams.set('q', searchInput.value)
      url.searchParams.delete('severity')
      url.searchParams.delete('status')
      var href = url.toString().replace(/%2F/g, '/').replace(/\+/g, '%20')
      window.location.href = href
    }, 300)
  })
})
