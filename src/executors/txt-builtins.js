import { ShellError } from '../core/index.js';
import { processTemplates } from '../utils/index.js';

/**
 * Converts string to uppercase and writes to runtime context ($)
 *
 * @param {string} input - String to convert
 * @param {string} contextName - Name to store result in runtime context ($)
 * @param {Object} context - Full context object (includes $ namespace)
 * @param {Object} runtimeContext - Runtime context object ($) where result will be written
 * @returns {Promise<void>} Resolves when conversion completes
 */
export async function executeTxtUppercase(input, contextName, context, runtimeContext) {
  try {
    const processedInput = processTemplates(input, context);
    const result = String(processedInput).toUpperCase();
    runtimeContext[contextName] = result;
  } catch (error) {
    throw new ShellError(`Text uppercase failed: ${error.message}`, 'txt::uppercase', 1);
  }
}

/**
 * Converts string to lowercase and writes to runtime context ($)
 */
export async function executeTxtLowercase(input, contextName, context, runtimeContext) {
  try {
    const processedInput = processTemplates(input, context);
    const result = String(processedInput).toLowerCase();
    runtimeContext[contextName] = result;
  } catch (error) {
    throw new ShellError(`Text lowercase failed: ${error.message}`, 'txt::lowercase', 1);
  }
}

/**
 * Trims whitespace from string and writes to runtime context ($)
 */
export async function executeTxtTrim(input, contextName, context, runtimeContext) {
  try {
    const processedInput = processTemplates(input, context);
    const result = String(processedInput).trim();
    runtimeContext[contextName] = result;
  } catch (error) {
    throw new ShellError(`Text trim failed: ${error.message}`, 'txt::trim', 1);
  }
}

/**
 * Replaces text in string and writes to runtime context ($)
 */
export async function executeTxtReplace(config, contextName, context, runtimeContext) {
  try {
    const processedConfig = processTemplates(config, context);
    const { input, search, replace, flags = 'g' } = processedConfig;

    if (!input || search === undefined || replace === undefined) {
      throw new Error('Replace requires: input, search, replace');
    }

    const regex = new RegExp(search, flags);
    const result = String(input).replace(regex, replace);
    runtimeContext[contextName] = result;
  } catch (error) {
    throw new ShellError(`Text replace failed: ${error.message}`, 'txt::replace', 1);
  }
}

/**
 * Splits string into array and writes to runtime context ($)
 */
export async function executeTxtSplit(config, contextName, context, runtimeContext) {
  try {
    const processedConfig = processTemplates(config, context);
    const { input, delimiter = ',' } = processedConfig;

    if (!input) {
      throw new Error('Split requires: input');
    }

    const result = String(input).split(delimiter);
    runtimeContext[contextName] = result;
  } catch (error) {
    throw new ShellError(`Text split failed: ${error.message}`, 'txt::split', 1);
  }
}

/**
 * Joins array into string and writes to runtime context ($)
 */
export async function executeTxtJoin(config, contextName, context, runtimeContext) {
  try {
    if (!config || typeof config !== 'object') {
      throw new Error('Join requires: input (array)');
    }

    let input;
    if (typeof config.input === 'string') {
      const templateMatch = config.input.match(/^\{\{\s*\$\.([^}|?!]+?)\s*\}\}$/);
      if (templateMatch) {
        const rawPath = templateMatch[1].trim().replace(/\[(['"]?(\w+)['"]?)\]/g, '.$2');
        let value = context?.$;
        for (const part of rawPath.split('.')) {
          if (value === null || value === undefined || !Object.prototype.hasOwnProperty.call(value, part)) {
            value = undefined;
            break;
          }
          value = /^\d+$/.test(part) ? value[parseInt(part, 10)] : value[part];
        }
        input = value;
      } else {
        input = processTemplates(config.input, context);
      }
    } else {
      input = processTemplates(config.input, context);
    }

    const delimiter = config.delimiter !== undefined ? processTemplates(config.delimiter, context) : ',';

    if (!Array.isArray(input)) {
      throw new Error('Join requires: input (array)');
    }

    const result = input.join(delimiter);
    runtimeContext[contextName] = result;
  } catch (error) {
    throw new ShellError(`Text join failed: ${error.message}`, 'txt::join', 1);
  }
}

