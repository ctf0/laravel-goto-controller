import * as vscode from 'vscode'
import {getThrottle} from '../libs/Config'
import {throttleResolver} from '../libs/ThrottleResolver'

export class ThrottleHoverProvider implements vscode.HoverProvider {
    async provideHover(doc: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
        if (doc.languageId !== 'php') {
            return undefined
        }

        const config = getThrottle()
        const [definitionIndex] = await throttleResolver.getIndexes(config)
        const offset = doc.offsetAt(position)
        const text = doc.getText()

        for (const match of text.matchAll(throttleResolver.callerRegex(config))) {
            if (!this.isOffsetInside(offset, match.index!, match[0].length)) {
                continue
            }

            const name = match[0].slice(config.caller.length)
            const files = definitionIndex.get(name)

            if (!files?.length) {
                continue
            }

            const range = new vscode.Range(doc.positionAt(match.index!), doc.positionAt(match.index! + match[0].length))
            const args = encodeURIComponent(JSON.stringify([files, name]))
            const label = files.length === 1 ? files[0].label : 'Go to Definition'
            const markdown = new vscode.MarkdownString(`[${label}](command:lgc.openLink?${args})`)
            markdown.isTrusted = true

            return new vscode.Hover(markdown, range)
        }

        return undefined
    }

    private isOffsetInside(offset: number, start: number, length: number): boolean {
        return offset >= start && offset <= start + length
    }
}
