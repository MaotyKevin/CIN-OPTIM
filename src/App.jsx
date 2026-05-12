import { useState } from 'react'
import reactLogo from './assets/react.svg'
import viteLogo from './assets/vite.svg'
import heroImg from './assets/hero.png'
import './App.css'
import CineOptim from './CineOptim.jsx'

function App() {
  const [count, setCount] = useState(0)

  return (
    <>    
     <CineOptim></CineOptim>
    </>
  )
}

export default App
