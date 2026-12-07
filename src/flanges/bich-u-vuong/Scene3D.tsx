import React from 'react';
import { RectFlange3DMesh } from '../../core/components/RectFlange3DMesh';
import type { BichUParams, FlangeScene3DProps } from '../../core/types';

export const BichUScene3D: React.FC<FlangeScene3DProps<BichUParams>> = ({
  params,
  computed,
  showDuct,
  explode,
  onQuickInteract,
  onMeshContextMenu,
}) => {
  return (
    <RectFlange3DMesh
      flangeType="bich-u-vuong"
      params={params}
      computed={computed}
      showDuct={showDuct}
      explode={explode}
      onQuickInteract={onQuickInteract}
      onMeshContextMenu={onMeshContextMenu}
    />
  );
};
