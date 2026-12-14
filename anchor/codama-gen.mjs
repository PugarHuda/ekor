// Same as `pnpm codama:js`, which breaks on Windows paths: render the JS client from the IDL.
import { readFileSync } from 'node:fs'
import { createFromRoot } from 'codama'
import { rootNodeFromAnchor } from '@codama/nodes-from-anchor'
import { renderVisitor } from '@codama/renderers-js'

const idl = JSON.parse(readFileSync(new URL('./target/idl/ekor.json', import.meta.url)))
await createFromRoot(rootNodeFromAnchor(idl)).accept(
  renderVisitor('anchor/src/client/js', { generatedFolder: 'generated', kitImportStrategy: 'rootOnly', syncPackageJson: false }),
)
