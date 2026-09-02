import * as vscode from 'vscode'
import {getThrottle} from '../libs/Config'
import {throttleResolver, type ThrottleFile} from '../libs/ThrottleResolver'

export type {ThrottleFile} from '../libs/ThrottleResolver'

export class ThrottleLinkProvider implements vscode.DocumentLinkProvider {
    refresh(): void {
        throttleResolver.refresh()
    }

    async provideDocumentLinks(doc: vscode.TextDocument): Promise<vscode.DocumentLink[]> {
        if (doc.languageId !== 'php') {
            return []
        }

        const config = getThrottle()
        const [definitionIndex, usageIndex] = await throttleResolver.getIndexes(config)
        const links: vscode.DocumentLink[] = []
        const text = doc.getText()

        // usage side: throttle:name -> definition files
        for (const match of text.matchAll(throttleResolver.callerRegex(config))) {
            const name = match[0].slice(config.caller.length)
            const files = definitionIndex.get(name)

            if (files?.length) {
                links.push(this.createLink(this.rangeAt(doc, match.index!, match[0].length), files, name))
            }
        }

        // definition side: RateLimiter::for('name') -> usage files
        for (const match of text.matchAll(throttleResolver.methodRegex(config))) {
            const files = usageIndex.get(match[1])

            if (files?.length) {
                const query = `${config.caller}${match[1]}`
                links.push(this.createLink(this.rangeAt(doc, match.index! + 1, match[1].length), files, query))
            }
        }

        return links
    }

    private rangeAt(doc: vscode.TextDocument, index: number, length: number): vscode.Range {
        return new vscode.Range(doc.positionAt(index), doc.positionAt(index + length))
    }

    private createLink(
        range: vscode.Range,
        files: ThrottleFile[],
        query: string,
    ): vscode.DocumentLink {
        const args = encodeURIComponent(JSON.stringify([files, query]))
        const link = new vscode.DocumentLink(
            range,
            vscode.Uri.parse(`command:lgc.openLink?${args}`),
        )
        link.tooltip = files.length === 1 ? files[0].label : 'Open related files'

        return link
    }
}
