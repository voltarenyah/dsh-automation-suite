/**
 * Ambient declarations for the DeepSeek Harness runtime modules this plugin uses.
 *
 * Why this file exists: DSH ships `@deepseek-ai/dsh-tools` etc. with type
 * declarations, but the copy this repository develops against is extracted from
 * the installed app's `resources/app.asar`, and that production build carries no
 * `.d.ts` files at all (root AGENTS.md §4). This mirrors only what the plugin
 * actually touches; the sibling packages do the same.
 *
 * It must stay a **script** (no top-level import/export) so each `declare module`
 * augments the global module map.
 */

declare module '@deepseek-ai/cordis' {
  /** A cordis plugin: an object carrying an `apply`, or a plugin function. */
  export type Plugin = object

  /** The harness logger. */
  export interface Logger {
    (name?: string): Logger
    debug(message: string): void
    info(message: string): void
    warn(message: string): void
    error(message: string): void
  }

  /** Public shape of a cordis context, reduced to the members this plugin reads. */
  export interface Context {
    readonly tools: import('@deepseek-ai/dsh-tools').ToolRuntime
    readonly logger: Logger
    get(name: string): unknown
    provide(name: string, value: unknown): void
  }
}

declare module '@deepseek-ai/dsh-tools' {
  export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

  export interface ValueSchemaAnnotations {
    description?: string
    title?: string
    default?: JsonValue
    examples?: JsonValue
  }

  export interface StringValueSchemaSpec extends ValueSchemaAnnotations {
    type: 'string'
    enum?: readonly string[]
    const?: string
  }

  export interface NumberValueSchemaSpec extends ValueSchemaAnnotations {
    type: 'number'
  }

  export interface IntegerValueSchemaSpec extends ValueSchemaAnnotations {
    type: 'integer'
  }

  export interface BooleanValueSchemaSpec extends ValueSchemaAnnotations {
    type: 'boolean'
  }

  export interface NullValueSchemaSpec extends ValueSchemaAnnotations {
    type: 'null'
  }

  export interface ArrayValueSchemaSpec extends ValueSchemaAnnotations {
    type: 'array'
    items?: ValueSchemaSpec
  }

  export interface ObjectValueSchemaSpec extends ValueSchemaAnnotations {
    type: 'object'
    properties?: ParameterSchemaSpec
    additionalProperties: boolean
  }

  export interface JsonValueSchemaSpec extends ValueSchemaAnnotations {
    type: 'json'
  }

  export type ValueSchemaSpec =
    | StringValueSchemaSpec
    | NumberValueSchemaSpec
    | IntegerValueSchemaSpec
    | BooleanValueSchemaSpec
    | NullValueSchemaSpec
    | ArrayValueSchemaSpec
    | ObjectValueSchemaSpec
    | JsonValueSchemaSpec

  export type ParameterPropertySpec = ValueSchemaSpec & { required?: true }
  export type ParameterSchemaSpec = { [key: string]: ParameterPropertySpec }

  type StringKeyOf<S> = Extract<keyof S, string>

  export type InferArgs<S> = {
    [K in StringKeyOf<S> as S[K] extends { required: true } ? K : never]: InferValue<S[K]>
  } & {
    [K in StringKeyOf<S> as S[K] extends { required: true } ? never : K]?: InferValue<S[K]>
  }

  export type InferValue<S> = S extends { type: 'string' }
    ? S extends { enum: readonly (infer E)[] }
      ? E
      : string
    : S extends { type: 'number' | 'integer' }
      ? number
      : S extends { type: 'boolean' }
        ? boolean
        : S extends { type: 'null' }
          ? null
          : S extends { type: 'array' }
            ? S extends { items: infer I }
              ? InferValue<I>[]
              : JsonValue[]
            : S extends { type: 'object'; additionalProperties: boolean }
              ? S extends { properties: infer P }
                ? InferProperties<P>
                : Record<string, JsonValue>
              : JsonValue

  export type InferProperties<P> = {
    [K in StringKeyOf<P> as P[K] extends { required: true } ? K : never]: InferValue<P[K]>
  } & {
    [K in StringKeyOf<P> as P[K] extends { required: true } ? never : K]?: InferValue<P[K]>
  }

  export interface ContentBlock {
    type: 'text'
    text: string
  }

  export interface ToolRunContext {
    readonly signal: AbortSignal
    readonly callId?: string
    readonly agent?: {
      readonly session: {
        readonly header: {
          readonly cwd?: string
        }
      }
    }
  }

  export interface RawJsonSchema {
    readonly type?: string
    readonly description?: string
    readonly properties?: { readonly [key: string]: RawJsonSchema }
    readonly required?: readonly string[]
    readonly items?: RawJsonSchema
    readonly additionalProperties?: boolean
    readonly enum?: readonly JsonValue[]
    readonly [key: string]: unknown
  }

  export interface ToolDefinition {
    readonly name: string
    readonly description: string
    readonly parameters: RawJsonSchema
    readonly output: {
      readonly schema: RawJsonSchema
      readonly render: (args: never, value: never) => ContentBlock[]
    }
    readonly timeoutMs?: number
    readonly isConcurrencySafe?: (args: never) => boolean
    readonly execute: (args: never, exec: ToolRunContext) => Promise<unknown>
  }

  export interface DefineToolOptions<S extends ParameterSchemaSpec, O extends ValueSchemaSpec> {
    readonly name: string
    readonly description: string
    readonly parameters: S
    readonly output: {
      readonly schema: O
      render(args: InferArgs<S>, value: InferValue<O>): ContentBlock[]
    }
    readonly timeoutMs?: number
    readonly isConcurrencySafe?: (args: InferArgs<S>) => boolean
    execute(args: InferArgs<S>, exec: ToolRunContext): Promise<InferValue<O>>
  }

  export function defineTool<const S extends ParameterSchemaSpec, O extends ValueSchemaSpec>(
    options: DefineToolOptions<S, O>,
  ): ToolDefinition

  export interface ToolRuntime {
    register(definition: ToolDefinition): () => void
  }
}

declare module '@deepseek-ai/schemastery' {
  export default class Schema<S = unknown, T = S> {
    default(value: T): Schema<S, T>
    description(text: string): Schema<S, T>

    static const<const V>(value: V): Schema<V>
    static string(): Schema<string>
    static number(): Schema<number>
    static natural(): Schema<number>
    static boolean(): Schema<boolean>
    static array<X>(inner: Schema<X>): Schema<X[]>
    static object<X extends Record<string, Schema>>(
      dict: X,
    ): Schema<{ [K in keyof X]: X[K] extends Schema<unknown, infer T> ? T : never }>
  }
}
