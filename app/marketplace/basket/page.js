import { Suspense } from "react";
import Basket from "./Basket";

export default function BasketPage() {
  return (
    <Suspense fallback={<Basket />}>
      <Basket />
    </Suspense>
  );
}