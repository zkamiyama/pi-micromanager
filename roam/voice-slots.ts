// Slot to model row. Each group of 15 contains five child, adult and elder voices.
export const slots = [
	5, 20, 7, 22, 12, 14, 0, 15, 1, 16, 2, 17, 3, 18, 4, 19, 6, 21, 8, 23, 10, 25, 11, 26, 27, 13, 28, 29, 9, 24,
];
export function femaleSlot(slot: number) {
	return slots[slot] >= 15;
}
