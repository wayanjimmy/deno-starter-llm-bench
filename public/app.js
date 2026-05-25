// Vanilla client-side enhancement entrypoint.
// Keep small. Pages must work without JS.

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('search-input')
  const incidentsListBody = document.getElementById('incidents-list-body')
  const filterForm = document.getElementById('filter-form')

  if (searchInput && incidentsListBody && filterForm) {
    let timeoutId = null

    searchInput.addEventListener('input', () => {
      clearTimeout(timeoutId)
      timeoutId = setTimeout(async () => {
        const severitySelect = document.getElementById('severity-select')
        const statusSelect = document.getElementById('status-select')

        const params = new URLSearchParams()
        params.set('q', searchInput.value)
        if (severitySelect && severitySelect.value) {
          params.set('severity', severitySelect.value)
        }
        if (statusSelect && statusSelect.value) {
          params.set('status', statusSelect.value)
        }

        const url = `/incidents?${params.toString()}`

        try {
          const res = await fetch(url)
          if (!res.ok) return
          const htmlText = await res.text()
          const parser = new DOMParser()
          const doc = parser.parseFromString(htmlText, 'text/html')
          const newBody = doc.getElementById('incidents-list-body')
          if (newBody) {
            incidentsListBody.innerHTML = newBody.innerHTML
          }
          window.history.replaceState(null, '', url)
        } catch (err) {
          console.error('Error fetching search results:', err)
        }
      }, 300)
    })
  }
})
