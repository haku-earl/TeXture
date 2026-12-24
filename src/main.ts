import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { applyLastAppearance } from './lib/settings/appearance'

applyLastAppearance()

const app = mount(App, {
  target: document.getElementById('app')!,
})

export default app
