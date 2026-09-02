import * as vscode from 'vscode'
import escapeStringRegexp from 'escape-string-regexp'
import {getThrottle, getThrottleSearchExclude} from './Config'

export type ThrottleFile = {
    label   : string
    fileUri : string
}

type ThrottleConfig = ReturnType<typeof getThrottle>

const READ_CONCURRENCY = 16

export class ThrottleResolver {
    private definitionIndex : Map<string, ThrottleFile[]> | undefined
    private usageIndex      : Map<string, ThrottleFile[]> | undefined
    private cacheKey        = ''

    methodRegex({method}: ThrottleConfig): RegExp {
        return new RegExp(`(?<=${escapeStringRegexp(method)}\\()['"]([^'"$*]*?)['"]`, 'g')
    }

    callerRegex({caller}: ThrottleConfig): RegExp {
        return new RegExp(`${escapeStringRegexp(caller)}[A-Za-z_][A-Za-z0-9_.-]*`, 'g')
    }

    refresh(): void {
        this.cacheKey = ''
        this.definitionIndex = undefined
        this.usageIndex = undefined
    }

    async getIndexes(config: ThrottleConfig): Promise<[Map<string, ThrottleFile[]>, Map<string, ThrottleFile[]>]> {
        const cacheKey = `${config.method}|${config.caller}`

        if (this.cacheKey === cacheKey && this.definitionIndex && this.usageIndex) {
            return [this.definitionIndex, this.usageIndex]
        }

        const files = await this.readFiles()
        const definitionIndex = this.buildIndex(files, this.methodRegex(config), (match) => match[1])
        const usageIndex = this.buildIndex(files, this.callerRegex(config), (match) => match[0].slice(config.caller.length))

        this.cacheKey = cacheKey
        this.definitionIndex = definitionIndex
        this.usageIndex = usageIndex

        return [definitionIndex, usageIndex]
    }

    private buildIndex(
        files: {file: ThrottleFile, text: string}[],
        regex: RegExp,
        keyOf: (match: RegExpExecArray) => string,
    ): Map<string, ThrottleFile[]> {
        const index = new Map<string, ThrottleFile[]>()

        for (const {file, text} of files) {
            const uniqueKeys = new Set([...text.matchAll(regex)].map(keyOf))

            for (const key of uniqueKeys) {
                const bucket = index.get(key)

                if (bucket) {
                    bucket.push(file)
                } else {
                    index.set(key, [file])
                }
            }
        }

        return index
    }

    private async readFiles(): Promise<{file: ThrottleFile, text: string}[]> {
        const uris = await vscode.workspace.findFiles('**/*.php', getThrottleSearchExclude().join(','))
        const files: {file: ThrottleFile, text: string}[] = []

        for (let offset = 0; offset < uris.length; offset += READ_CONCURRENCY) {
            const batch = uris.slice(offset, offset + READ_CONCURRENCY)
            files.push(...await this.readBatch(batch))
        }

        return files
    }

    private readBatch(uris: vscode.Uri[]): Promise<{file: ThrottleFile, text: string}[]> {
        return Promise.all(uris.map(async(uri) => ({
            file : {
                label   : vscode.workspace.asRelativePath(uri, false),
                fileUri : uri.fsPath,
            },
            text : Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'),
        })))
    }
}

export const throttleResolver = new ThrottleResolver()
