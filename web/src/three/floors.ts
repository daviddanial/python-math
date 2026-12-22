/** Floor keys, the same in the model and the database: "ground", "1", "2" …, "b1" for a basement. */
export const floorOrder = (key: string) => (key === 'ground' ? 0 : /^b\d+$/i.test(key) ? -Number(key.slice(1)) : Number(key) || 0);
/** As written on a lift button. */
export const floorLabel = (key: string) => (key === 'ground' ? 'G' : /^b\d+$/i.test(key) ? key.toUpperCase() : key);
