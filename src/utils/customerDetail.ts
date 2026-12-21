/** The line under a customer's name in a picker: the address's first line, or else the city. */
export function customerDetail(address: string | undefined, city: string | undefined): string | undefined {
  if (address) return address.split(/[,\n]/)[0].trim();
  return city?.length ? city : undefined;
}
