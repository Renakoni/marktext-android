import type { Config } from 'dompurify';
import DOMPurify from 'dompurify';

const purifier = DOMPurify();
const sanitize: typeof DOMPurify.sanitize = purifier.sanitize;
const { isValidAttribute } = purifier;

export { Config, isValidAttribute };

export default sanitize;
