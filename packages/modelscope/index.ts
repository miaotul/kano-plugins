import { definePlugin } from '@syncshio/kano-plugin-sdk'
import { createModelScopeProvider } from './provider'

export default definePlugin({
  modelMarkets: [createModelScopeProvider()]
})
