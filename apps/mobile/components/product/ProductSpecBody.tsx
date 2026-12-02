import { Colors } from "@/constants/Colors";
import { useLanguage } from "@/contexts/LanguageContext";
import type { ProductSpecDetail } from "@/lib/api/products";
import { familyLabel, foldSpecRows, fuelTypeOf } from "@/lib/product-spec";
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Image, Linking, Pressable, Text, View } from "react-native";

/**
 * The trusted product sheet: identity header (image, brand, `Trusted specs`
 * badge, model name, family/engine-type chips, staff note), the folded spec
 * groups and the staff reference link. Shared by the `/spec/...` screen and
 * the ad detail's inline block so the two cannot drift.
 */
export default function ProductSpecBody({
  product,
}: {
  product: ProductSpecDetail;
}) {
  const { t } = useLanguage();
  // Admin-selected engine type wins; older pages without one fall back to a
  // `Fuel Type` row in the spec sheet.
  const engineType = product.engineType ?? fuelTypeOf(product.specGroups);
  const referenceUrl =
    product.referenceUrl && /^https?:\/\//i.test(product.referenceUrl)
      ? product.referenceUrl
      : null;
  // Uploaded gallery first; otherwise the model image is the single fallback.
  const uploadedImages = product.images ?? [];
  const galleryImages =
    uploadedImages.length > 0
      ? uploadedImages
      : product.image
        ? [product.image]
        : [];
  const [selectedImage, setSelectedImage] = useState(0);
  const activeImageIndex =
    selectedImage < galleryImages.length ? selectedImage : 0;
  const activeImage = galleryImages[activeImageIndex] ?? null;

  return (
    <>
      <View className="bg-neutral-surface px-4 py-5 dark:bg-gray-900">
        <View
          style={{ aspectRatio: 3 / 2 }}
          className="relative w-full items-center justify-center overflow-hidden rounded-sm bg-neutral-background dark:bg-gray-800"
        >
          {activeImage ? (
            <Image
              source={{ uri: activeImage }}
              style={{ width: "100%", height: "100%" }}
              resizeMode={uploadedImages.length > 0 ? "cover" : "contain"}
              accessibilityLabel={`${product.brandName} ${product.modelName}`}
            />
          ) : (
            <View className="h-full w-full items-center justify-center rounded-sm bg-neutral-border/40 dark:bg-gray-700">
              <Text className="text-4xl font-bold text-neutral-text-sub dark:text-gray-300">
                {product.brandName.charAt(0).toUpperCase()}
              </Text>
            </View>
          )}
        </View>

        {galleryImages.length > 1 ? (
          <View className="mt-2 flex-row gap-2">
            {galleryImages.map((image, index) => (
              <Pressable
                key={`${image}-${index}`}
                onPress={() => setSelectedImage(index)}
                accessibilityRole="button"
                accessibilityLabel={`Show image ${index + 1}`}
                accessibilityState={{ selected: index === activeImageIndex }}
                className={`relative aspect-square min-w-0 flex-1 overflow-hidden rounded-sm border-2 ${
                  index === activeImageIndex
                    ? "border-primary"
                    : "border-transparent"
                }`}
              >
                <Image
                  source={{ uri: image }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                />
              </Pressable>
            ))}
          </View>
        ) : null}

        <View className="mt-4 flex-row items-center justify-between gap-3">
          <Text className="min-w-0 flex-1 text-xs font-semibold uppercase tracking-wide text-neutral-text-sub dark:text-gray-400">
            {product.brandName}
          </Text>
          <View className="flex-row flex-wrap items-center gap-2">
            <View className="flex-row items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1">
              <Ionicons
                name="checkmark-circle"
                size={14}
                color={Colors.primary.DEFAULT}
              />
              <Text className="text-xs font-semibold text-primary dark:text-sky-300">
                {t("trustedSpecs")}
              </Text>
            </View>
          </View>
        </View>

        <View className="mt-3 flex-row items-start justify-between gap-3">
          <Text className="min-w-0 flex-1 text-xl font-bold leading-tight text-neutral-text-main dark:text-white">
            {product.modelName}
          </Text>
          <View className="flex-row flex-wrap items-center justify-end gap-2">
            <View className="rounded-full border border-neutral-border bg-neutral-background px-3 py-1 dark:border-gray-700 dark:bg-gray-800">
              <Text className="text-xs text-neutral-text-main dark:text-gray-200">
                {familyLabel(product.family)}
              </Text>
            </View>
            {engineType ? (
              <View className="rounded-full border border-neutral-border bg-neutral-background px-3 py-1 dark:border-gray-700 dark:bg-gray-800">
                <Text className="text-xs text-neutral-text-main dark:text-gray-200">
                  {engineType}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <Text className="mt-2 text-sm leading-5 text-neutral-text-sub dark:text-gray-400">
          {t("trustedSpecsNote")}
        </Text>
      </View>

      <View className="h-2 bg-neutral-border dark:bg-gray-800" />

      <View className="bg-neutral-surface px-4 py-4 dark:bg-gray-900">
        <Text className="text-base font-bold text-neutral-text-main dark:text-white">
          {t("specifications")}
        </Text>

        {product.specGroups.length === 0 ? (
          <Text className="mt-3 text-sm text-neutral-text-sub dark:text-gray-400">
            {t("specsEmpty")}
          </Text>
        ) : (
          <View className="mt-3 gap-3">
            {product.specGroups.map((group, groupIndex) => (
              <View
                key={`${group.title}-${groupIndex}`}
                className="rounded-md border border-neutral-border bg-neutral-background/40 p-4 dark:border-gray-800 dark:bg-gray-950/40"
              >
                <View className="flex-row items-center gap-2">
                  <View className="h-4 w-1 rounded-full bg-primary" />
                  <Text className="flex-1 text-sm font-bold text-neutral-text-main dark:text-white">
                    {group.title}
                  </Text>
                </View>
                <View className="mt-2">
                  {foldSpecRows(group.rows).map((row, rowIndex, foldedRows) => (
                    <View
                      key={`${row.label}-${rowIndex}`}
                      className={`flex-row items-baseline gap-3 py-2.5 ${
                        rowIndex === foldedRows.length - 1
                          ? ""
                          : "border-b border-neutral-border/70 dark:border-gray-800"
                      }`}
                    >
                      <Text className="flex-1 text-xs leading-5 text-neutral-text-sub dark:text-gray-400">
                        {row.label}
                      </Text>
                      <View className="flex-1">
                        {row.values.map((value, valueIndex) => (
                          <Text
                            key={valueIndex}
                            className="text-right text-sm leading-5 text-neutral-text-main dark:text-gray-100"
                          >
                            {value}
                          </Text>
                        ))}
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            ))}
          </View>
        )}

        {referenceUrl ? (
          <View className="mt-3 rounded-md border border-neutral-border bg-neutral-background/40 p-4 dark:border-gray-800 dark:bg-gray-950/40">
            <View className="flex-row items-center gap-2">
              <View className="h-4 w-1 rounded-full bg-primary" />
              <Text className="flex-1 text-sm font-bold text-neutral-text-main dark:text-white">
                {t("reference")}
              </Text>
            </View>
            <View className="mt-2 flex-row items-baseline gap-3 py-2.5">
              <Text className="flex-1 text-xs leading-5 text-neutral-text-sub dark:text-gray-400">
                {t("referenceSource")}
              </Text>
              <Text
                className="flex-1 text-right text-sm leading-5 text-primary underline dark:text-sky-300"
                onPress={() => Linking.openURL(referenceUrl)}
              >
                {referenceUrl}
              </Text>
            </View>
          </View>
        ) : null}
      </View>
    </>
  );
}
