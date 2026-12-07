import React from 'react';
import { RectFlange3DMesh } from '../../core/components/RectFlange3DMesh';
import type { BichVParams, FlangeScene3DProps } from '../../core/types';

export const BichVTuyChonScene3D: React.FC<FlangeScene3DProps<BichVParams>> = ({
  params,
  showDuct,
  explode,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  return (
    <RectFlange3DMesh
      flangeType="bich-v-tuy-chon"
      params={params}
      showDuct={showDuct}
      explode={explode}
      onQuickInteract={onQuickInteract}
      onMeshContextMenu={onMeshContextMenu}
    />
  );
};
