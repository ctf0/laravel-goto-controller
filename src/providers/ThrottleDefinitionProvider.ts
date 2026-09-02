import * as vscode from 'vscode'
import escapeStringRegexp from 'escape-string-regexp'
import {getThrottle} from '../libs/Config'
import {throttleResolver} from '../libs/ThrottleResolver'
import type {ThrottleFile} from '../libs/ThrottleResolver'

export class ThrottleDefinitionProvider implements vscode.DefinitionProvider {
    async provideDefinition(
        doc: vscode.TextDocument,
        position: vscode.Position,
    ): Promise<vscode.Definition> {
        if (doc.languageId !== 'php') {
            return []
        }

        const config = getThrottle()
        const [definitionIndex, usageIndex] = await throttleResolver.getIndexes(config)
        const offset = doc.offsetAt(position)
        const text = doc.getText()

        const callerLocations = await this.findCallerTarget(text, offset, config, definitionIndex)

        if (callerLocations) {
            return callerLocations
        }

        const definitionLocations = await this.findDefinitionTarget(text, offset, config, usageIndex)

        if (definitionLocations) {
            return definitionLocations
        }

        return []
    }

    private async findCallerTarget(
        text: string,
        offset: number,
        config: ReturnType<typeof getThrottle>,
        definitionIndex: Map<string, ThrottleFile[]>,
    ): Promise<vscode.Location[] | undefined> {
        for (const match of text.matchAll(throttleResolver.callerRegex(config))) {
            if (!this.isOffsetInside(offset, match.index!, match[0].length)) {
                continue
            }

            const name = match[0].slice(config.caller.length)
            const files = definitionIndex.get(name)

            if (files?.length) {
                return this.locationsForDefinitionFiles(files, name, config.method)
            }
        }

        return undefined
    }

    private async findDefinitionTarget(
        text: string,
        offset: number,
        config: ReturnType<typeof getThrottle>,
        usageIndex: Map<string, ThrottleFile[]>,
    ): Promise<vscode.Location[] | undefined> {
        for (const match of text.matchAll(throttleResolver.methodRegex(config))) {
            const name = match[1]
            const nameStart = match.index! + 1

            if (!this.isOffsetInside(offset, nameStart, name.length)) {
                continue
            }

            const files = usageIndex.get(name)

            if (files?.length) {
                return this.locationsForCallerFiles(files, config.caller, name)
            }
        }

        return undefined
    }

    private isOffsetInside(offset: number, start: number, length: number): boolean {
        return offset >= start && offset <= start + length
    }

    private async locationsForDefinitionFiles(files: ThrottleFile[], name: string, method: string): Promise<vscode.Location[]> {
        const nameEsc = escapeStringRegexp(name)
        const methodEsc = escapeStringRegexp(method)
        const methodRegex = new RegExp(`${methodEsc}\\(['"]${nameEsc}['"]`, 'g')
        const fallbackRegex = new RegExp(nameEsc, 'g')
        const locations: vscode.Location[] = []

        for (const file of files) {
            const perFile = await this.locationsInFile(file, (text, uri) => this.findDefinitionRanges(text, uri, method, name, methodRegex, fallbackRegex))
            locations.push(...perFile)
        }

        return locations
    }

    private async locationsForCallerFiles(files: ThrottleFile[], caller: string, name: string): Promise<vscode.Location[]> {
        const query = `${caller}${name}`
        const queryRegex = new RegExp(escapeStringRegexp(query), 'g')
        const locations: vscode.Location[] = []

        for (const file of files) {
            const perFile = await this.locationsInFile(file, (text, uri) => this.findCallerRanges(text, uri, queryRegex))
            locations.push(...perFile)
        }

        return locations
    }

    private async locationsInFile(
        file: ThrottleFile,
        find: (text: string, uri: vscode.Uri) => Promise<vscode.Location[]>,
    ): Promise<vscode.Location[]> {
        const uri = vscode.Uri.file(file.fileUri)

        try {
            const bytes = await vscode.workspace.fs.readFile(uri)
            const text = Buffer.from(bytes).toString('utf8')
            const result = await find(text, uri)

            if (result.length > 0) {
                return result
            }

            return [new vscode.Location(uri, new vscode.Position(0, 0))]
        } catch {
            return [new vscode.Location(uri, new vscode.Position(0, 0))]
        }
    }

    private async findDefinitionRanges(
        text: string,
        uri: vscode.Uri,
        method: string,
        name: string,
        methodRegex: RegExp,
        fallbackRegex: RegExp,
    ): Promise<vscode.Location[]> {
        const docForOffsets = await vscode.workspace.openTextDocument(uri)
        const methodMatches = [...text.matchAll(methodRegex)]

        if (methodMatches.length > 0) {
            return methodMatches.map((match) => {
                const startIndex = match.index! + method.length + 2
                const start = docForOffsets.positionAt(startIndex)
                const end = docForOffsets.positionAt(startIndex + name.length)

                return new vscode.Location(uri, new vscode.Range(start, end))
            })
        }

        const fallback = [...text.matchAll(fallbackRegex)][0]

        if (fallback) {
            const start = docForOffsets.positionAt(fallback.index!)
            const end = docForOffsets.positionAt(fallback.index! + fallback[0].length)

            return [new vscode.Location(uri, new vscode.Range(start, end))]
        }

        return []
    }

    private async findCallerRanges(text: string, uri: vscode.Uri, queryRegex: RegExp): Promise<vscode.Location[]> {
        const doc = await vscode.workspace.openTextDocument(uri)
        const match = [...text.matchAll(queryRegex)][0]

        if (!match) {
            return []
        }

        const start = doc.positionAt(match.index!)
        const end = doc.positionAt(match.index! + match[0].length)

        return [new vscode.Location(uri, new vscode.Range(start, end))]
    }
}
