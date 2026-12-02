import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ViewportPaginationControls } from '../../src/components/reading/ViewportPaginationControls'

function Harness() {
  const [ready, setReady] = useState(true)
  const [busy, setBusy] = useState(false)
  const [count, setCount] = useState(0)
  const [page, setPage] = useState(2)
  return (
    <div style={{ padding: 40 }}>
      <button
        id='disable'
        type='button'
        onClick={() => {
          setReady(false)
          setBusy(true)
        }}
      >
        disable
      </button>
      <button
        id='enable'
        type='button'
        onClick={() => {
          setReady(true)
          setBusy(false)
        }}
      >
        enable
      </button>
      <div data-testid='count' style={{ padding: 8 }}>
        {count}
      </div>
      <button type='button' onClick={() => setPage(1)}>
        First page
      </button>
      <button type='button' onClick={() => setPage(3)}>
        Last page
      </button>
      <ViewportPaginationControls
        navigation={{ busy, canPrevious: page > 1, canNext: page < 3 }}
        ready={ready}
        theme='light'
        onPrevious={() => setCount((value) => value + 1)}
        onNext={() => setCount((value) => value + 1)}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Harness />)
