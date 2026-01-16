# Known Issues

## @effect/cli: Options after positional arguments are not parsed

**Issue**: When using @effect/cli, options placed after positional arguments are reported as "unknown argument".

**Example**:
```bash
# This fails:
browser open https://example.com --profile true
# Error: Received unknown argument: '--profile'

# This works:
browser open --profile true https://example.com
```

**Root Cause**: In Effect CLI, the options parser processes arguments in order. When it encounters a positional argument (like a URL), it passes remaining tokens to the Args parser. Options that appear after the positional argument are then treated as unknown by the Args parser.

**Code References**:
- `@effect/cli/src/internal/commandDescriptor.ts:569-601` - Options parsed before args
- `@effect/cli/src/internal/options.ts:1723-1788` - parseCommandLine function
- `@effect/cli/src/internal/cliApp.ts:112-115` - Error generation

**Workaround**: Always place options before positional arguments in command invocations.

**Consider filing**: An issue at https://github.com/Effect-TS/effect/issues to discuss whether the CLI should support options appearing after positional arguments (like GNU-style argument parsing).
