import { assertEquals } from "jsr:@std/assert@1";
import { EXTRA_DEVICE_MONTHLY_FEE_RWF, monthlyShopFeeRwf } from "./shop-management.ts";
Deno.test("each additional active desktop/mobile device costs FRw 1,000 per month",()=>{
 assertEquals(EXTRA_DEVICE_MONTHLY_FEE_RWF,1000);
 assertEquals(monthlyShopFeeRwf(1,1,1),5000);
 assertEquals(monthlyShopFeeRwf(1,1,2),6000);
 assertEquals(monthlyShopFeeRwf(1,1,4),8000);
});
Deno.test("branch and staff pricing charges FRw 1,000 per additional worker",()=>{
 assertEquals(monthlyShopFeeRwf(2,3,2),13000);
 // Three added workers cost FRw 3,000; two added devices cost FRw 2,000.
 assertEquals(monthlyShopFeeRwf(3,4,3),25000);
 assertEquals(monthlyShopFeeRwf(3,6,3),27000);
});
